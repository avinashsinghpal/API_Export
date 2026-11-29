import { logger } from "../logger";

export interface ApolloEnrichPersonItem {
  id?: string;
  first_name?: string;
  last_name?: string;
  name?: string;
  domain?: string;
  organization_name?: string;
  email?: string;
  linkedin_url?: string;
}

export interface ApolloEnrichedPerson {
  id: string;
  first_name?: string;
  last_name?: string;
  name?: string;
  title?: string;
  email?: string;
  email_status?: string;
  sanitized_phone?: string;
  phone_numbers?: Array<{ raw_number: string; sanitized_number: string; type: string }>;
  linkedin_url?: string;
  organization?: {
    name?: string;
    website_url?: string;
    primary_domain?: string;
    city?: string;
    state?: string;
    country?: string;
  };
}

export interface ApolloBulkMatchOptions {
  details: ApolloEnrichPersonItem[];
  revealPersonalEmails?: boolean;
  revealPhoneNumber?: boolean;
}

/**
 * Apollo.io Bulk Match enrichment (POST /api/v1/people/bulk_match).
 * Batch limit per request is strictly 10 people.
 * Reveals email by default (costs 1 credit per revealed record). Phone reveal is opt-in.
 */
export async function apolloBulkMatch(
  options: ApolloBulkMatchOptions
): Promise<{ matches: ApolloEnrichedPerson[]; creditsUsed: number }> {
  const apiKey = process.env.APOLLO_API_KEY;
  if (!apiKey || apiKey.includes("mock") || apiKey.includes("demo") || apiKey.includes("your-apollo")) {
    throw new Error("Apollo.io API key is not configured");
  }

  const { details, revealPersonalEmails = false, revealPhoneNumber = false } = options;

  if (!details || details.length === 0) {
    return { matches: [], creditsUsed: 0 };
  }

  const MAX_BATCH_SIZE = 10;
  const matches: ApolloEnrichedPerson[] = [];
  let creditsUsed = 0;

  for (let i = 0; i < details.length; i += MAX_BATCH_SIZE) {
    const batch = details.slice(i, i + MAX_BATCH_SIZE);

    const queryParams = new URLSearchParams();
    if (revealPersonalEmails) queryParams.set("reveal_personal_emails", "true");
    if (revealPhoneNumber) queryParams.set("reveal_phone_number", "true");

    const url = `https://api.apollo.io/api/v1/people/bulk_match${queryParams.toString() ? `?${queryParams.toString()}` : ""}`;

    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-cache",
          "x-api-key": apiKey,
        },
        body: JSON.stringify({ details: batch }),
      });
    } catch (networkErr: any) {
      logger.error({ error: networkErr.message }, "Apollo bulk match network error");
      throw new Error(`Apollo enrichment network error: ${networkErr.message}`);
    }

    if (res.status === 429) {
      const errText = await res.text().catch(() => "");
      logger.error({ status: 429, body: errText }, "Apollo bulk match rate limited");
      throw new Error("Apollo API rate limit reached (HTTP 429). Please retry in a few moments.");
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      logger.error({ status: res.status, body: errText }, "Apollo bulk match non-2xx error");
      throw new Error(`Apollo bulk match failed (HTTP ${res.status}): ${errText.slice(0, 200)}`);
    }

    const data = await res.json().catch(() => ({}));
    const returnedMatches: ApolloEnrichedPerson[] = data.matches || [];

    for (const match of returnedMatches) {
      if (match) {
        matches.push(match);
        // Each matched profile returned with email burns credit
        if (match.email) {
          creditsUsed++;
        }
      }
    }

    // Polite delay between batches if multiple batches
    if (i + MAX_BATCH_SIZE < details.length) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  return { matches, creditsUsed };
}
