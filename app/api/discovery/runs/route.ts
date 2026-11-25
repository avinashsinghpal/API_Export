import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { DiscoverySearchInputSchema, DiscoverySearchInput } from "@/lib/validations";
import { leadsStore, DiscoveryFunnelStats } from "@/lib/leads-store";
import {
  getProvider,
  getConfiguredProviders,
  isProviderConfigured,
} from "@/lib/providers/registry";
import { DiscoveryProvider } from "@/lib/providers/types";
import { validateEmailHygiene } from "@/lib/dns";
import { classifyLeadWithGemini } from "@/lib/gemini";
import { normalizeEmail, normalizeDomain, normalizePhone } from "@/lib/normalizer";
import { isFuzzyDuplicate } from "@/lib/dedupe";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/db";
import { checkQuotaSafety } from "@/lib/quota-manager";
import { checkGeoapifyBudget, estimateGeoapifyRequests } from "@/lib/geoapify-quota";
import { syncLeadsToGoogleSheet } from "@/lib/google-sheets";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth(req);

    // Retrieve from Prisma first
    try {
      const dbRuns = await prisma.discoveryRun.findMany({
        orderBy: { startedAt: "desc" },
        take: 10,
        include: {
          logs: {
            take: 5,
            orderBy: { ts: "desc" },
          },
        },
      });

      if (dbRuns && dbRuns.length > 0) {
        const mapped = dbRuns.map((r) => {
          let parsed: any = {};
          try {
            parsed = JSON.parse(r.params || "{}");
          } catch {}
          return {
            id: r.id,
            workspaceId: auth.workspaceId,
            product: parsed.product || "Singing Bowls",
            category: parsed.category || "Home Decor",
            country: parsed.country || "United States",
            state: parsed.state || null,
            city: parsed.city || null,
            sources: parsed.sources || ["Geoapify (OpenStreetMap)"],
            leadsFound: r.foundCount,
            duplicatesBlocked: r.duplicatesCount,
            invalidCount: 0,
            b2bCount: Math.max(0, r.foundCount - 1),
            costCredits: 0,
            status: r.status.toLowerCase(),
            date: r.startedAt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
            funnel: parsed.funnel || null,
          };
        });
        return NextResponse.json({ runs: mapped });
      }
    } catch {}

    const runs = leadsStore.listDiscoveryRuns(auth.workspaceId);
    return NextResponse.json({ runs });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 401 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    const body = await req.json();
    const input = DiscoverySearchInputSchema.parse(body);

    // 1. Resolve providers to run
    let providersToRun: DiscoveryProvider[] = [];

    if (input.providers && input.providers.length > 0) {
      for (const pId of input.providers) {
        const provider = getProvider(pId);
        if (provider) {
          const configured = await isProviderConfigured(pId);
          if (configured) {
            providersToRun.push(provider);
          } else {
            logger.info({ provider: pId }, `Provider ${pId} requested but not configured, skipping.`);
          }
        }
      }
    } else {
      // If no providers specified, default to all configured providers
      providersToRun = await getConfiguredProviders();
    }

    // If still no provider is configured, return HTTP 400 with required message
    if (providersToRun.length === 0) {
      return NextResponse.json(
        {
          error: "No discovery provider configured. Add GEOAPIFY_API_KEY (free) or GOOGLE_PLACES_API_KEY.",
        },
        { status: 400 }
      );
    }

    // 2. Quota / Budget safety checks
    if (providersToRun.some((p) => p.id === "geoapify")) {
      const estimate = await estimateGeoapifyRequests(input);
      const budgetCheck = await checkGeoapifyBudget(estimate.totalEstimatedRequests);
      if (!budgetCheck.allowed) {
        if (providersToRun.length === 1) {
          return NextResponse.json({ error: budgetCheck.message }, { status: 429 });
        }
        logger.warn({ message: budgetCheck.message }, "Skipping Geoapify provider due to daily budget limit");
        providersToRun = providersToRun.filter((p) => p.id !== "geoapify");
      }
    }

    if (providersToRun.some((p) => p.id === "google_places")) {
      const buyerTypeCount = input.buyerTypes?.length || 3;
      const safetyCheck = await checkQuotaSafety("google_places", buyerTypeCount);
      if (!safetyCheck.allowed) {
        // If google_places was the ONLY provider, return 429
        if (providersToRun.length === 1) {
          return NextResponse.json({ error: safetyCheck.message }, { status: 429 });
        }
        // Otherwise, drop google_places and continue with other providers
        logger.warn({ message: safetyCheck.message }, "Skipping Google Places provider due to quota safety limit");
        providersToRun = providersToRun.filter((p) => p.id !== "google_places");
      }
    }

    // 3. Setup multi-city slices or single city search
    const citiesToSearch: Array<{ city?: string; state?: string }> = [];
    if (input.cities && input.cities.length > 0) {
      for (const rawLine of input.cities) {
        const line = rawLine.trim();
        if (!line) continue;
        const [c, s] = line.split(",").map((p) => p.trim());
        citiesToSearch.push({ city: c || undefined, state: s || undefined });
      }
    } else if (input.city || input.state) {
      citiesToSearch.push({ city: input.city || undefined, state: input.state || undefined });
    } else {
      citiesToSearch.push({ city: undefined, state: undefined });
    }

    const runId = `RUN-${Date.now().toString().slice(-4)}`;
    const run = leadsStore.createDiscoveryRun(auth.workspaceId, {
      id: runId,
      product: input.product,
      category: input.category,
      country: input.country,
      state: input.state || undefined,
      city: input.city || undefined,
      sources: providersToRun.map((p) => p.name),
      status: "running",
    });

    const locationDesc = [input.city, input.state, input.country].filter(Boolean).join(", ");
    await leadsStore.addRunLog(
      runId,
      "INFO",
      `Generating targeted search queries for '${input.product}' in ${locationDesc || input.country}...`
    );

    const discoveredLeads: any[] = [];
    let duplicatesCount = 0;
    const maxTotalLeads = input.resultCap || 60;

    // Funnel stats tracking (Task 3)
    const funnel: DiscoveryFunnelStats = {
      rawDiscovered: {},
      totalRaw: 0,
      matchedBuyerType: 0,
      missingContact: 0,
      deduplicated: 0,
      hygieneFiltered: {
        total: 0,
        disposable: 0,
        syntax: 0,
        mxFail: 0,
      },
      saved: 0,
    };

    // In-run deduplication and contact enrichment structures
    const inRunByDomain = new Map<string, number>();
    const inRunByPhone = new Map<string, number>();
    const inRunCompanies: Array<{ company: string; city?: string; index: number }> = [];

    // Allocate result cap fairly across providers and cities so every query gets searched
    const totalSlices = Math.max(1, providersToRun.length * citiesToSearch.length);
    const perSliceCap = Math.max(5, Math.ceil(maxTotalLeads / totalSlices));

    for (const cityTarget of citiesToSearch) {
      if (discoveredLeads.length >= maxTotalLeads) break;

      const sliceInput: DiscoverySearchInput = {
        ...input,
        city: cityTarget.city,
        state: cityTarget.state,
        resultCap: perSliceCap,
      };

      for (const provider of providersToRun) {
        if (discoveredLeads.length >= maxTotalLeads) break;

        await leadsStore.addRunLog(runId, "INFO", `Connecting to ${provider.name}...`);

        try {
          for await (const rawLead of provider.search(sliceInput)) {
            // Stage 1: rawDiscovered
            funnel.rawDiscovered[provider.id] = (funnel.rawDiscovered[provider.id] || 0) + 1;
            funnel.totalRaw++;

            // Stage 2: matchedBuyerType
            funnel.matchedBuyerType++;

            const hasWebsite = Boolean(rawLead.website && rawLead.website.trim());
            const hasPhone = Boolean(rawLead.phone && rawLead.phone.trim());

            // Stage 3: missingContact (filtered if keepNoContact is not enabled)
            if (!hasWebsite && !hasPhone && !input.keepNoContact) {
              funnel.missingContact++;
              continue;
            }

            const domain = normalizeDomain(rawLead.website || "");
            const cleanEmail = rawLead.email ? normalizeEmail(rawLead.email) : "";
            const normPhone = normalizePhone(rawLead.phone || "");

            // Stage 4: Deduplication check
            // A. Check duplicates within the current discovery run (cross-provider dedupe & enrichment)
            let duplicateInRunIndex: number | undefined;
            if (domain && inRunByDomain.has(domain)) {
              duplicateInRunIndex = inRunByDomain.get(domain);
            } else if (normPhone && inRunByPhone.has(normPhone)) {
              duplicateInRunIndex = inRunByPhone.get(normPhone);
            } else if (rawLead.company) {
              const existingCompanies = inRunCompanies.map((c) => c.company);
              const fuzzy = isFuzzyDuplicate(rawLead.company, existingCompanies, 0.90);
              if (fuzzy.isDuplicate && fuzzy.matchedWith) {
                const matchedItem = inRunCompanies.find((c) => c.company === fuzzy.matchedWith);
                if (matchedItem && (!matchedItem.city || !rawLead.city || matchedItem.city.toLowerCase() === rawLead.city.toLowerCase())) {
                  duplicateInRunIndex = matchedItem.index;
                }
              }
            }

            if (duplicateInRunIndex !== undefined) {
              duplicatesCount++;
              funnel.deduplicated++;
              const existingLead = discoveredLeads[duplicateInRunIndex];
              if (existingLead) {
                const provName = provider.name;
                if (!existingLead.sources?.includes(provName)) {
                  existingLead.sources = [...(existingLead.sources || [existingLead.source]), provName];
                }
                // Enrich missing contact info
                if (!existingLead.email && cleanEmail) existingLead.email = cleanEmail;
                if (!existingLead.phone && rawLead.phone) existingLead.phone = rawLead.phone;
                if (!existingLead.website && rawLead.website) existingLead.website = rawLead.website;
                if (!existingLead.address && rawLead.address) existingLead.address = rawLead.address;
                if (!existingLead.contactName && rawLead.contactName) existingLead.contactName = rawLead.contactName;
              }
              continue;
            }

            // B. Check duplicates against existing workspace database
            if (cleanEmail || domain) {
              const dup = leadsStore.findDuplicate(auth.workspaceId, cleanEmail || `info@${domain}`, domain);
              if (dup) {
                duplicatesCount++;
                funnel.deduplicated++;
                await leadsStore.addRunLog(
                  runId,
                  "WARN",
                  `Deduplication shield blocked: '${rawLead.company}' matches existing record (${dup.company}).`
                );
                continue;
              }
            }

            // Stage 5: Email hygiene check (if email is present)
            let hygiene = {
              isValid: null as boolean | null,
              reason: "No email provided; ready for crawler enrichment",
            };
            if (cleanEmail) {
              hygiene = await validateEmailHygiene(cleanEmail);
              if (hygiene.isValid === false) {
                funnel.hygieneFiltered.total++;
                const reasonLower = (hygiene.reason || "").toLowerCase();
                if (reasonLower.includes("disposable")) {
                  funnel.hygieneFiltered.disposable = (funnel.hygieneFiltered.disposable || 0) + 1;
                } else if (reasonLower.includes("syntax")) {
                  funnel.hygieneFiltered.syntax = (funnel.hygieneFiltered.syntax || 0) + 1;
                } else {
                  funnel.hygieneFiltered.mxFail = (funnel.hygieneFiltered.mxFail || 0) + 1;
                }
              }
            }

            // AI classification with Gemini
            const classification = await classifyLeadWithGemini({
              company: rawLead.company,
              website: rawLead.website,
              snippet: rawLead.snippet,
              product: input.product,
              category: input.category,
            });

            // Stage 6: Save lead (never drop lead just because email is missing or unverified)
            const { lead: createdLead } = leadsStore.createLead(auth.workspaceId, {
              company: rawLead.company,
              website: rawLead.website || (domain ? `https://${domain}` : ""),
              contactName: rawLead.contactName || undefined,
              contactTitle: rawLead.contactTitle || undefined,
              email: cleanEmail,
              phone: rawLead.phone || "",
              country: rawLead.country,
              state: rawLead.state || undefined,
              city: rawLead.city || undefined,
              address: rawLead.address || "",
              source: rawLead.source || "OVERTURE",
              sourceRef: rawLead.sourceRef || (domain ? `ref:${domain}` : `query:${input.product}`),
              product: input.product || "Singing Bowls",
              buyerType: classification.buyerType.toUpperCase() as any,
              emailValid: hygiene.isValid,
              emailValidationReason: hygiene.reason,
              aiClass: classification.classification === "unknown" ? null : classification.classification,
              aiConfidence: classification.confidence,
              aiReasoning: classification.reasoning,
              emailStatus: "not_sent",
              needsWebsiteResearch: rawLead.needsWebsiteResearch,
            });

            if (createdLead) {
              const leadIndex = discoveredLeads.length;
              (createdLead as any).sources = [provider.name];
              discoveredLeads.push(createdLead);
              funnel.saved++;

              if (domain) inRunByDomain.set(domain, leadIndex);
              if (normPhone) inRunByPhone.set(normPhone, leadIndex);
              inRunCompanies.push({ company: rawLead.company, city: rawLead.city, index: leadIndex });

              await leadsStore.addRunLog(
                runId,
                "SUCCESS",
                `Discovered candidate buyer: ${createdLead.company} (${createdLead.buyerType})`
              );
            }

            if (discoveredLeads.length >= maxTotalLeads) {
              break;
            }
          }
        } catch (err: any) {
          logger.warn({ provider: provider.id, error: err.message }, "Provider error during discovery search");
          await leadsStore.addRunLog(runId, "WARN", `Provider ${provider.name} warning: ${err.message}`);
        }
      }
    }

    // Finalize run
    run.leadsFound = discoveredLeads.length;
    run.duplicatesBlocked = duplicatesCount;
    run.invalidCount = discoveredLeads.filter((l) => l.emailValid === false).length;
    run.b2bCount = discoveredLeads.filter((l) => l.aiClass === "b2b").length;
    run.status = "completed";
    run.finishedAt = new Date().toISOString();
    run.funnel = funnel;

    await leadsStore.addRunLog(
      runId,
      "SUCCESS",
      `Discovery run completed. Found ${discoveredLeads.length} leads. Blocked ${duplicatesCount} duplicates.`
    );

    // Persist finalized run to SQLite if DB configured
    if (process.env.DATABASE_URL) {
      await prisma.discoveryRun
        .update({
          where: { id: runId },
          data: {
            status: "COMPLETED",
            foundCount: discoveredLeads.length,
            duplicatesCount,
            finishedAt: new Date(),
            params: JSON.stringify({
              product: input.product,
              category: input.category,
              country: input.country,
              state: input.state,
              city: input.city,
              sources: providersToRun.map((p) => p.name),
              funnel,
            }),
          },
        })
        .catch(() => {});
    }

    // Auto-sync discovered leads to Google Sheet if configured
    const settings = leadsStore.getSettings() as any;
    if (discoveredLeads.length > 0 && settings.googleSheetAutoSync !== false) {
      syncLeadsToGoogleSheet({
        webhookUrl: settings.googleSheetWebhookUrl,
        leads: discoveredLeads,
      }).catch((syncErr) => {
        logger.warn({ error: syncErr.message }, "Background Google Sheets auto-sync failed");
      });
    }

    return NextResponse.json({
      run,
      leads: discoveredLeads,
      funnel,
      message: `Discovered ${discoveredLeads.length} candidate B2B leads. Blocked ${duplicatesCount} duplicate companies.`,
    });
  } catch (err: any) {
    logger.error({ error: err.message }, "Discovery run API error");
    return NextResponse.json({ error: err.message || "Failed to execute discovery run" }, { status: 400 });
  }
}
