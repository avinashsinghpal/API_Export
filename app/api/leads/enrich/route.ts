import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { leadsStore } from "@/lib/leads-store";
import { enrichCompanyWebsite } from "@/lib/providers/crawler";
import { apolloBulkMatch } from "@/lib/providers/apollo-enrich";
import { checkApolloBudget, incrementApolloUsage } from "@/lib/apollo-quota";
import { validateEmailHygiene } from "@/lib/dns";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth(req);
    const body = await req.json();
    const { leadIds, revealPhone = false } = body as { leadIds: string[]; revealPhone?: boolean };

    if (!leadIds || !Array.isArray(leadIds) || leadIds.length === 0) {
      return NextResponse.json({ error: "No lead IDs provided for enrichment" }, { status: 400 });
    }

    // Separate leads into those with apolloPersonId vs other leads
    const apolloCandidates: Array<{ id: string; lead: any }> = [];
    const crawlerCandidates: Array<{ id: string; lead: any }> = [];

    for (const id of leadIds) {
      const lead = leadsStore.getLead(id, auth.workspaceId);
      if (!lead) continue;
      if (lead.apolloPersonId) {
        apolloCandidates.push({ id, lead });
      } else {
        crawlerCandidates.push({ id, lead });
      }
    }

    let apolloCreditsUsed = 0;
    let enrichedCount = 0;
    let manualReviewCount = 0;
    const enrichedResults: any[] = [];

    // 1. Enrich Apollo Candidates first (with quota safety check)
    if (apolloCandidates.length > 0) {
      const neededCredits = apolloCandidates.length;
      const budgetCheck = await checkApolloBudget(neededCredits);
      if (!budgetCheck.allowed) {
        return NextResponse.json(
          {
            error: budgetCheck.message || "Apollo credit limit exceeded.",
            code: "APOLLO_BUDGET_EXCEEDED",
            remaining: budgetCheck.remaining,
            limit: budgetCheck.limit,
          },
          { status: 402 }
        );
      }

      try {
        const details = apolloCandidates.map(({ lead }) => ({
          id: lead.apolloPersonId,
          domain: lead.domain || undefined,
          organization_name: lead.company,
        }));

        const { matches, creditsUsed } = await apolloBulkMatch({
          details,
          revealPhoneNumber: revealPhone,
        });

        apolloCreditsUsed = creditsUsed;
        if (creditsUsed > 0) {
          await incrementApolloUsage(creditsUsed);
        }

        // Map matches back to leads
        const matchesById = new Map<string, any>();
        matches.forEach((m) => {
          if (m.id) matchesById.set(String(m.id), m);
        });

        for (const { id, lead } of apolloCandidates) {
          const matched = matchesById.get(String(lead.apolloPersonId));
          if (matched && matched.email) {
            // Check compliance suppression before saving
            const emailLower = matched.email.toLowerCase().trim();
            const suppressed = leadsStore.isSuppressed(auth.workspaceId, emailLower);

            if (!suppressed) {
              const updates: any = {
                email: matched.email,
                emailLower,
                emailStatus: "not_sent",
                notes: lead.notes === "Needs enrichment" ? "Enriched via Apollo" : lead.notes,
              };

              if (matched.sanitized_phone && !lead.phone) {
                updates.phone = matched.sanitized_phone;
              }
              if (matched.linkedin_url) {
                updates.sourceRef = matched.linkedin_url;
              }
              if (matched.first_name || matched.last_name) {
                updates.contactName = [matched.first_name, matched.last_name].filter(Boolean).join(" ");
              }
              if (matched.title) {
                updates.contactTitle = matched.title;
              }

              // Run email hygiene validation
              const hygiene = await validateEmailHygiene(matched.email);
              updates.emailValid = hygiene.isValid;
              updates.emailValidationReason = hygiene.reason;

              leadsStore.updateLead(id, auth.workspaceId, updates);
              enrichedCount++;
              enrichedResults.push({
                leadId: id,
                company: lead.company,
                status: "enriched_apollo",
                email: matched.email,
                phone: updates.phone,
              });
              continue;
            }
          }

          // If Apollo did not return email, queue for website crawler fallback
          if (lead.website) {
            crawlerCandidates.push({ id, lead });
          }
        }
      } catch (apolloErr: any) {
        logger.error({ error: apolloErr.message }, "Apollo bulk enrichment failed; falling back to website crawler");
        // Fall back to crawler for any apollo candidates that have website
        for (const cand of apolloCandidates) {
          if (cand.lead.website) {
            crawlerCandidates.push(cand);
          }
        }
      }
    }

    // 2. Website Crawler Enrichment (for non-Apollo leads or Apollo fallback)
    for (const { id, lead } of crawlerCandidates) {
      if (!lead || !lead.website) continue;

      try {
        const result = await enrichCompanyWebsite(lead.website);

        const updates: any = {};
        if (result.bestEmail && (!lead.email || lead.email.includes("example.com") || lead.email.includes("sim_"))) {
          const emailLower = result.bestEmail.toLowerCase().trim();
          const suppressed = leadsStore.isSuppressed(auth.workspaceId, emailLower);
          if (!suppressed) {
            updates.email = result.bestEmail;
            updates.emailLower = emailLower;
            // Validate hygiene
            const hygiene = await validateEmailHygiene(result.bestEmail);
            updates.emailValid = hygiene.isValid;
            updates.emailValidationReason = hygiene.reason;
          }
        }
        if (result.bestPhone && !lead.phone) {
          updates.phone = result.bestPhone;
        }
        if (result.contactName && !lead.contactName) {
          updates.contactName = result.contactName;
          if (result.contactTitle) updates.contactTitle = result.contactTitle;
        }

        if (result.status === "needs_manual_review") {
          manualReviewCount++;
          updates.emailValidationReason = "Website blocks crawler / requires JS (needs manual review)";
        } else if (result.status === "enriched") {
          enrichedCount++;
          updates.sourceRef = result.sourceUrl;
        }

        if (Object.keys(updates).length > 0) {
          leadsStore.updateLead(id, auth.workspaceId, updates);
        }

        enrichedResults.push({
          leadId: id,
          company: lead.company,
          status: result.status,
          foundEmails: result.emails.length,
          bestEmail: result.bestEmail,
          socialLinks: result.socialLinks,
        });
      } catch (err: any) {
        logger.error({ leadId: id, error: err.message }, "Error enriching individual lead via crawler");
      }
    }

    return NextResponse.json({
      success: true,
      enrichedCount,
      manualReviewCount,
      apolloCreditsUsed,
      message: `Enriched ${enrichedCount} leads (Apollo credits used: ${apolloCreditsUsed}). Flagged ${manualReviewCount} for manual review.`,
      results: enrichedResults,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Enrichment request failed" }, { status: 500 });
  }
}
