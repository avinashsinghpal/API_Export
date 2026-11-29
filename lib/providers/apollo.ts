import { DiscoveryProvider } from "./types";
import { RawLead, DiscoverySearchInput } from "../validations";
import { logger } from "../logger";
import { getApolloTitlesForBuyerTypes, getBuyerTypeConfig } from "../buyer-type-map";

let apolloPlanBlocked = false;

export function isApolloPlanBlocked(): boolean {
  return apolloPlanBlocked;
}

export function resetApolloPlanBlocked(): void {
  apolloPlanBlocked = false;
}

/**
 * ApolloProvider implements B2B intelligence search using Apollo.io's POST /api/v1/mixed_people/api_search.
 * Search consumes 0 Apollo credits. Results include Apollo person id for subsequent selective email enrichment.
 */
export class ApolloProvider implements DiscoveryProvider {
  public id = "apollo";
  public name = "Apollo.io B2B Intelligence";

  private async fetchWithRetry(url: string, options: RequestInit, retries = 3, backoffMs = 1000): Promise<Response> {
    for (let attempt = 1; attempt <= retries; attempt++) {
      const res = await fetch(url, options);

      if (res.status === 429) {
        const retryAfter = res.headers.get("retry-after");
        const delay = retryAfter ? parseInt(retryAfter, 10) * 1000 : backoffMs * Math.pow(2, attempt - 1);
        logger.warn({ attempt, delay, status: 429 }, "Apollo.io rate limited (HTTP 429), backing off...");
        if (attempt === retries) {
          const bodyText = await res.text().catch(() => "");
          logger.error({ status: 429, body: bodyText }, "Apollo.io rate limit exceeded retries");
          return res;
        }
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }

      if (!res.ok) {
        if (res.status !== 403) {
          const bodyText = await res.clone().text().catch(() => "");
          logger.error({ status: res.status, body: bodyText }, "Apollo.io API returned non-2xx status");
        }
      }

      return res;
    }

    return new Response(JSON.stringify({ error: "Apollo.io request retries exhausted" }), { status: 504 });
  }

  public async *search(input: DiscoverySearchInput): AsyncIterable<RawLead> {
    if (apolloPlanBlocked) {
      return;
    }

    const apiKey = process.env.APOLLO_API_KEY;

    logger.info({ provider: this.id, product: input.product }, "Querying Apollo.io buyer search");

    if (!apiKey || apiKey.includes("mock") || apiKey.includes("demo") || apiKey.includes("your-apollo")) {
      logger.info({ provider: this.id }, "Apollo.io API key not configured, skipping Apollo provider");
      return;
    }

    // Build person titles from buyer types
    const buyerTypes = input.buyerTypes && input.buyerTypes.length > 0 ? input.buyerTypes : ["Wholesaler", "Importer"];
    const personTitles = getApolloTitlesForBuyerTypes(buyerTypes);

    // Build locations: "United States", and state/city if given
    const personLocations: string[] = ["United States"];
    if (input.state) {
      personLocations.push(input.state);
    }
    if (input.city) {
      personLocations.push(input.city);
    }

    // Keyword tags from product & category
    const keywordTags = [input.product];
    if (input.category && input.category.trim() && input.category !== input.product) {
      keywordTags.push(input.category.trim());
    }

    const maxPerPage = 100;
    let page = 1;
    let totalYielded = 0;
    const targetCap = input.resultCap || 60;

    while (totalYielded < targetCap) {
      const perPage = Math.min(maxPerPage, targetCap - totalYielded);

      const requestBody = {
        q_organization_keyword_tags: keywordTags,
        person_titles: personTitles,
        include_similar_titles: true,
        person_locations: personLocations,
        page,
        per_page: perPage,
      };

      let res: Response;
      try {
        res = await this.fetchWithRetry("https://api.apollo.io/api/v1/mixed_people/api_search", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-cache",
            "x-api-key": apiKey,
          },
          body: JSON.stringify(requestBody),
        });
      } catch (networkErr: any) {
        logger.error({ error: networkErr.message, provider: this.id }, "Apollo API network error");
        return;
      }

      if (!res.ok) {
        const bodyText = await res.text().catch(() => "");
        let errorCode = "";
        let errorMsg = `Apollo.io API error (HTTP ${res.status})`;
        try {
          const parsed = JSON.parse(bodyText);
          errorCode = parsed.error_code || parsed.error_details?.code || "";
          if (parsed.error) {
            errorMsg = `Apollo.io: ${parsed.error}`;
          }
        } catch {}

        if (res.status === 403 && (errorCode === "API_INACCESSIBLE" || bodyText.includes("API_INACCESSIBLE"))) {
          logger.warn({ status: res.status, error_code: errorCode || "API_INACCESSIBLE" }, "Apollo API error");
          apolloPlanBlocked = true;
          throw new Error("Apollo API requires a paid Apollo plan");
        }

        logger.error({ status: res.status, body: bodyText }, "Apollo.io API returned non-2xx status");
        throw new Error(errorMsg);
      }

      const data = await res.json().catch(() => ({}));
      const people: any[] = data.people || [];

      if (people.length === 0) {
        break; // No more results
      }

      for (const person of people) {
        const org = person.organization;
        // REMOVE all fabricated fallbacks. Skip records with no organization name.
        if (!org || !org.name || typeof org.name !== "string" || !org.name.trim()) {
          continue;
        }

        // Contact name: firstName + lastName or masked name, leave empty if absent
        const contactParts = [person.first_name, person.last_name || person.last_name_obfuscated].filter(Boolean);
        const contactName = contactParts.join(" ").trim() || undefined;

        // Determine buyerType
        let buyerType = "UNKNOWN";
        if (input.buyerTypes && input.buyerTypes.length === 1) {
          buyerType = input.buyerTypes[0].toUpperCase();
        } else if (person.title) {
          const titleLower = person.title.toLowerCase();
          if (titleLower.includes("import")) buyerType = "IMPORTER";
          else if (titleLower.includes("wholesale")) buyerType = "WHOLESALER";
          else if (titleLower.includes("retail") || titleLower.includes("store")) buyerType = "RETAILER";
          else if (titleLower.includes("distribut")) buyerType = "DISTRIBUTOR";
          else if (titleLower.includes("wellness") || titleLower.includes("spa")) buyerType = "WELLNESS_STORE";
          else if (titleLower.includes("showroom") || titleLower.includes("decor")) buyerType = "SHOWROOM";
        }

        const rawLead: RawLead = {
          company: org.name.trim(),
          website: org.website_url || (org.primary_domain ? `https://${org.primary_domain}` : undefined),
          phone: person.sanitized_phone || org.phone || undefined,
          address: org.street_address || undefined,
          city: person.city || org.city || undefined,
          state: person.state || org.state || undefined,
          country: person.country || org.country || input.country || "United States",
          contactName: contactName || undefined,
          contactTitle: person.title || undefined,
          email: person.email || undefined, // typically empty on api_search
          source: "APOLLO",
          sourceRef: person.id ? `apollo:${person.id}` : undefined,
          apolloPersonId: person.id ? String(person.id) : undefined,
          buyerType: buyerType as any,
          snippet: org.short_description || undefined,
          notes: "Needs enrichment",
        };

        yield rawLead;
        totalYielded++;

        if (totalYielded >= targetCap) {
          break;
        }
      }

      const totalPages = data.pagination?.total_pages || 1;
      if (page >= totalPages || page >= 500) {
        break;
      }
      page++;

      // Polite throttle (approx 50 req/min limit -> ~1.2s between calls)
      await new Promise((resolve) => setTimeout(resolve, 1200));
    }
  }
}
