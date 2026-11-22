import { DiscoveryProvider } from "./types";
import { RawLead, DiscoverySearchInput } from "../validations";
import { logger } from "../logger";
import { getCachedQuery, setCachedQuery } from "../query-cache";
import { prisma } from "../db";
import { getBuyerTypeConfig, MAX_KEYWORDS_PER_BUYER_TYPE } from "../buyer-type-map";
import { incrementGeoapifyUsage, checkGeoapifyBudget } from "../geoapify-quota";

const GEOCODE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const RATE_LIMIT_DELAY_MS = 220; // safe rate limiter for 5 req/s max
const MAX_RETRIES = 3;
const MAX_PAGES = 3;
const PAGE_SIZE = 50;

// Off-target commercial categories & keywords to filter out locally
const OFF_TARGET_REGEX = /\b(gas station|fuel|convenience store|pharmacy|cvs|walgreens|mcdonald|subway|burger king|auto repair|car wash|tire)\b/i;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function redactApiKey(urlOrMsg: string): string {
  return urlOrMsg.replace(/apiKey=[^&]+/gi, "apiKey=[REDACTED]");
}

let lastRequestTimestamp = 0;

async function rateLimitedFetch(url: string, options?: RequestInit): Promise<Response> {
  const now = Date.now();
  const elapsed = now - lastRequestTimestamp;
  if (elapsed < RATE_LIMIT_DELAY_MS) {
    await sleep(RATE_LIMIT_DELAY_MS - elapsed);
  }
  lastRequestTimestamp = Date.now();

  let attempt = 0;
  let delay = 250;

  while (attempt <= MAX_RETRIES) {
    try {
      const response = await fetch(url, options);

      if (response.status === 401 || response.status === 403) {
        const errorText = await response.text().catch(() => "");
        const redactedUrl = redactApiKey(url);
        throw new Error(
          `Geoapify API auth error (${response.status}): Invalid or restricted API key. URL: ${redactedUrl}. Body: ${errorText.slice(0, 200)}`
        );
      }

      if ((response.status === 429 || response.status >= 500) && attempt < MAX_RETRIES) {
        attempt++;
        logger.warn(
          { status: response.status, attempt, url: redactApiKey(url) },
          `Geoapify API returned ${response.status}, retrying in ${delay}ms...`
        );
        await sleep(delay);
        delay *= 2;
        continue;
      }

      return response;
    } catch (err: any) {
      if (err.message && err.message.includes("auth error")) {
        throw err;
      }
      if (attempt < MAX_RETRIES) {
        attempt++;
        logger.warn({ attempt, error: err.message }, `Geoapify fetch attempt failed, retrying in ${delay}ms...`);
        await sleep(delay);
        delay *= 2;
        continue;
      }
      throw new Error(`Geoapify fetch failed: ${redactApiKey(err.message || String(err))}`);
    }
  }

  throw new Error("Geoapify request failed after maximum retries");
}

export interface GeocodeResult {
  place_id?: string;
  bbox?: [number, number, number, number]; // [min_lon, min_lat, max_lon, max_lat]
  lat?: number;
  lon?: number;
  city?: string;
  state?: string;
  country?: string;
  formatted?: string;
}

export async function geocodeLocation(
  locationQuery: string,
  apiKey: string
): Promise<GeocodeResult | null> {
  const cacheKey = `geoapify:geocode:${locationQuery.toLowerCase().trim()}`;
  const cached = await getCachedQuery(cacheKey);
  if (cached && typeof cached === "object") {
    return cached as GeocodeResult;
  }

  const url = `https://api.geoapify.com/v1/geocode/search?text=${encodeURIComponent(
    locationQuery
  )}&filter=countrycode:us&limit=1&apiKey=${apiKey}`;

  const res = await rateLimitedFetch(url);
  await incrementGeoapifyUsage(1);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    logger.warn({ status: res.status, body: text.slice(0, 150) }, "Geoapify geocoding failed");
    return null;
  }

  const data = await res.json();
  const feature = data.features?.[0];
  if (!feature) {
    return null;
  }

  const props = feature.properties || {};
  const bbox = feature.bbox || props.bbox;

  const result: GeocodeResult = {
    place_id: props.place_id,
    bbox: Array.isArray(bbox) && bbox.length === 4 ? (bbox as [number, number, number, number]) : undefined,
    lat: props.lat ?? feature.geometry?.coordinates?.[1],
    lon: props.lon ?? feature.geometry?.coordinates?.[0],
    city: props.city || props.county,
    state: props.state,
    country: props.country,
    formatted: props.formatted,
  };

  await setCachedQuery(cacheKey, result, GEOCODE_CACHE_TTL_MS);
  return result;
}

export function buildSpatialFilter(geocode: GeocodeResult): string | null {
  if (geocode.bbox && geocode.bbox.length === 4) {
    const [minLon, minLat, maxLon, maxLat] = geocode.bbox;
    return `rect:${minLon},${minLat},${maxLon},${maxLat}`;
  }
  if (geocode.place_id) {
    return `place:${geocode.place_id}`;
  }
  if (typeof geocode.lon === "number" && typeof geocode.lat === "number") {
    return `circle:${geocode.lon},${geocode.lat},25000`;
  }
  return null;
}

export class GeoapifyProvider implements DiscoveryProvider {
  public id = "geoapify";
  public name = "Geoapify (OpenStreetMap)";

  public async *search(input: DiscoverySearchInput): AsyncIterable<RawLead> {
    // 1. Resolve API key from env or settings DB
    let apiKey = process.env.GEOAPIFY_API_KEY;
    if (!apiKey || apiKey.length < 5 || apiKey.includes("your-geoapify")) {
      if (process.env.DATABASE_URL) {
        try {
          const setting = (await prisma.setting.findUnique({ where: { id: "default" } })) as any;
          if (setting?.geoapifyApiKey) {
            apiKey = setting.geoapifyApiKey;
          }
        } catch {}
      }
    }

    if (!apiKey || apiKey.length < 5 || apiKey.includes("your-geoapify")) {
      logger.info({ provider: this.id }, "Geoapify API key not configured, skipping Geoapify provider");
      return;
    }

    // 2. Build location query & geocode
    const locationParts = [input.city, input.state, input.country || "United States"].filter(Boolean);
    const locationQuery = locationParts.join(", ");
    if (!locationQuery.trim()) {
      logger.warn({ provider: this.id }, "No location specified for Geoapify search");
      return;
    }

    const geocode = await geocodeLocation(locationQuery, apiKey);
    if (!geocode) {
      logger.warn({ provider: this.id, location: locationQuery }, "Could not geocode location for Geoapify");
      return;
    }

    const spatialFilter = buildSpatialFilter(geocode);
    if (!spatialFilter) {
      logger.warn({ provider: this.id, location: locationQuery }, "Could not construct spatial filter from geocode result");
      return;
    }

    const buyerTypes = input.buyerTypes && input.buyerTypes.length > 0
      ? input.buyerTypes
      : ["Wholesalers", "Showrooms", "Importers"];

    const maxLeads = input.resultCap || 60;
    let totalYielded = 0;
    const seenPlaceIds = new Set<string>();

    // 3. For each buyer type, query Geoapify Places with pagination & local keyword matching
    for (const buyerType of buyerTypes) {
      if (totalYielded >= maxLeads) break;

      const mapping = getBuyerTypeConfig(buyerType);
      const categoriesParam = mapping.categories.join(",");
      const nameKeywords = mapping.nameKeywords || [];

      // Up to MAX_PAGES pagination per buyer type, capped by daily budget
      for (let page = 0; page < MAX_PAGES; page++) {
        if (totalYielded >= maxLeads) break;

        const budgetCheck = await checkGeoapifyBudget(1);
        if (!budgetCheck.allowed) {
          logger.warn({ message: budgetCheck.message, provider: this.id }, "Geoapify daily budget reached, stopping pagination");
          break;
        }

        const offset = page * PAGE_SIZE;
        const limit = Math.min(PAGE_SIZE, maxLeads - totalYielded);

        let placesUrl = `https://api.geoapify.com/v2/places?categories=${encodeURIComponent(
          categoriesParam
        )}&filter=${encodeURIComponent(spatialFilter)}&limit=${limit}&offset=${offset}&apiKey=${apiKey}`;

        // Broader categories with radius/proximity around centroid
        if (typeof geocode.lon === "number" && typeof geocode.lat === "number") {
          placesUrl += `&bias=proximity:${geocode.lon},${geocode.lat}`;
        }

        // Strict name filter is OFF by default. Only include if explicitly requested:
        if ((input as any).strictNameFilter && nameKeywords.length > 0) {
          placesUrl += `&name=${encodeURIComponent(nameKeywords[0])}`;
        }

        let response: Response;
        try {
          response = await rateLimitedFetch(placesUrl);
          await incrementGeoapifyUsage(1);
        } catch (err: any) {
          logger.error({ error: redactApiKey(err.message || String(err)), provider: this.id }, "Geoapify search request failed");
          if (err.message && err.message.includes("auth error")) {
            throw err;
          }
          break;
        }

        if (!response.ok) {
          const errBody = await response.text().catch(() => "");
          logger.warn({ status: response.status, body: errBody.slice(0, 150) }, "Geoapify places request returned non-OK status");
          break;
        }

        const data = await response.json();
        const features = data.features || [];
        if (features.length === 0) {
          break;
        }

        for (const feat of features) {
          const props = feat.properties || {};
          const placeId = props.place_id;

          if (placeId && seenPlaceIds.has(placeId)) {
            continue;
          }
          if (placeId) {
            seenPlaceIds.add(placeId);
          }

          const companyName = props.name;
          if (!companyName || !companyName.trim()) {
            continue;
          }

          // Local keyword and off-target filter: filters out off-target shops
          const fullText = `${companyName} ${props.categories?.join(" ") || ""} ${props.datasource?.raw?.description || ""} ${props.datasource?.raw?.shop || ""}`;
          if (OFF_TARGET_REGEX.test(fullText)) {
            continue;
          }

          // If strict name filter was explicitly enabled, require keyword match
          if ((input as any).strictNameFilter && nameKeywords.length > 0) {
            const lowerText = fullText.toLowerCase();
            const keywordMatch = nameKeywords.some((kw) => lowerText.includes(kw.toLowerCase()));
            if (!keywordMatch) {
              continue;
            }
          }

          const raw = props.datasource?.raw || {};
          const website = props.website || raw.website || raw["contact:website"] || undefined;
          const phone = props.contact?.phone || raw.phone || raw["contact:phone"] || undefined;
          const email = props.contact?.email || raw.email || raw["contact:email"] || undefined;

          // NEVER default city/state to "Austin" or "Texas"!
          const parsedCity = props.city || props.county || geocode.city || input.city || undefined;
          const parsedState = props.state || geocode.state || input.state || undefined;
          const parsedCountry = props.country || geocode.country || input.country || "United States";
          const formattedAddress = props.formatted || [props.address_line1, props.address_line2].filter(Boolean).join(", ") || undefined;

          const lat = typeof props.lat === "number" ? props.lat : feat.geometry?.coordinates?.[1];
          const lon = typeof props.lon === "number" ? props.lon : feat.geometry?.coordinates?.[0];

          // Infer buyer type enum
          let inferredBuyerType: any = "UNKNOWN";
          const btUpper = buyerType.toUpperCase().replace(/\s+/g, "_").replace(/S$/, "");
          if (["IMPORTER", "WHOLESALER", "RETAILER", "DISTRIBUTOR", "SHOWROOM", "WELLNESS_STORE"].includes(btUpper)) {
            inferredBuyerType = btUpper;
          } else if (buyerType.toLowerCase().includes("wholesale")) {
            inferredBuyerType = "WHOLESALER";
          } else if (buyerType.toLowerCase().includes("import")) {
            inferredBuyerType = "IMPORTER";
          } else if (buyerType.toLowerCase().includes("showroom")) {
            inferredBuyerType = "SHOWROOM";
          } else if (buyerType.toLowerCase().includes("wellness") || buyerType.toLowerCase().includes("yoga")) {
            inferredBuyerType = "WELLNESS_STORE";
          } else {
            inferredBuyerType = "RETAILER";
          }

          const lead: RawLead = {
            company: companyName.trim(),
            website: website ? (website.startsWith("http") ? website : `https://${website}`) : undefined,
            phone,
            email,
            address: formattedAddress,
            city: parsedCity,
            state: parsedState,
            country: parsedCountry,
            source: "GEOAPIFY",
            sourceRef: placeId ? `geoapify:${placeId}` : undefined,
            buyerType: inferredBuyerType,
            categories: props.categories || [],
            lat: typeof lat === "number" ? lat : undefined,
            lng: typeof lon === "number" ? lon : undefined,
            needsWebsiteResearch: !website,
          };

          yield lead;
          totalYielded++;
          if (totalYielded >= maxLeads) break;
        }
      }
    }
  }
}
