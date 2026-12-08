import { DiscoveryProvider } from "./types";
import { RawLead, DiscoverySearchInput } from "../validations";
import { logger } from "../logger";
import { getCachedQuery, setCachedQuery } from "../query-cache";
import { geocodeLocation } from "./geoapify";
import { geocodeNominatim, calculateBoundingBox } from "../nominatim";
import {
  resolveOvertureRelease,
  buildOvertureSql,
  executeDuckDBQuery,
  OvertureRawRow,
} from "../overture-query";
import { getOvertureBuyerTypeConfig } from "../buyer-type-map";

const OVERTURE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/**
 * Normalizes website URLs by removing query parameters and tracking parameters.
 */
export function normalizeWebsiteUrl(rawUrl?: string | null): string | undefined {
  if (!rawUrl || !rawUrl.trim()) return undefined;
  let clean = rawUrl.trim();
  if (!clean.startsWith("http://") && !clean.startsWith("https://")) {
    clean = `https://${clean}`;
  }
  try {
    const parsed = new URL(clean);
    const paramsToKeep = new URLSearchParams();
    parsed.searchParams.forEach((val, key) => {
      const k = key.toLowerCase();
      if (!k.startsWith("utm_") && !k.startsWith("fbclid") && !k.startsWith("gclid") && k !== "ref") {
        paramsToKeep.append(key, val);
      }
    });
    const searchStr = paramsToKeep.toString() ? `?${paramsToKeep.toString()}` : "";
    const pathname = parsed.pathname.replace(/\/$/, "");
    return `${parsed.origin}${pathname}${searchStr}`;
  } catch {
    return clean;
  }
}

/**
 * Maps an Overture Parquet row to the application's RawLead shape.
 * Never defaults city/state to "Austin"/"Texas".
 */
export function mapOvertureRowToLead(
  row: OvertureRawRow,
  defaultCountry = "United States"
): RawLead {
  const website = normalizeWebsiteUrl(row.website);
  const cleanState = row.state ? row.state.replace(/^US-/i, "").trim() : undefined;

  let country = defaultCountry;
  if (row.country) {
    country =
      row.country.toUpperCase() === "US" || row.country.toUpperCase() === "USA"
        ? "United States"
        : row.country;
  }

  const metadataNotes = JSON.stringify({
    overtureConfidence: row.confidence ?? null,
    basicCategory: row.basic_category ?? null,
    taxonomyPrimary: row.taxonomy_primary ?? null,
    brandName: row.brand_name ?? null,
  });

  return {
    company: (row.company || "Unknown Business").trim(),
    website,
    phone: row.phone ? row.phone.trim() : undefined,
    email: row.email ? row.email.toLowerCase().trim() : undefined,
    address: row.address ? row.address.trim() : undefined,
    city: row.city ? row.city.trim() : undefined,
    state: cleanState || undefined,
    country,
    source: "OVERTURE",
    sourceRef: row.id,
    buyerType: "UNKNOWN",
    snippet: row.basic_category ? `Overture Category: ${row.basic_category}` : undefined,
    lat: typeof row.ymin === "number" ? row.ymin : undefined,
    lng: typeof row.xmin === "number" ? row.xmin : undefined,
    needsWebsiteResearch: !website,
    categories: row.taxonomy_primary ? [row.taxonomy_primary] : undefined,
    notes: metadataNotes,
    overtureConfidence: typeof row.confidence === "number" ? row.confidence : undefined,
    basicCategory: row.basic_category || undefined,
    taxonomyPrimary: row.taxonomy_primary || undefined,
  };
}

export class OvertureProvider implements DiscoveryProvider {
  public id = "overture";
  public name = "Overture Maps";

  public async *search(input: DiscoverySearchInput): AsyncIterable<RawLead> {
    const country = input.country || "United States";
    const radiusKm = (input as any).radiusKm ? Number((input as any).radiusKm) : 25;
    const excludeBrands = (input as any).excludeBrands !== false;
    const requireWebsiteOrPhone = (input as any).keepNoContact !== true;
    const minConfidence = (input as any).minConfidence ? Number((input as any).minConfidence) : 0.5;
    const limit = input.resultCap || 200;

    // 1. Resolve location centroid
    const locationParts = [input.city, input.state, country].filter(Boolean);
    const locationQuery = locationParts.join(", ");

    if (!locationQuery.trim()) {
      throw new Error("No location specified for Overture search. Please provide a city, state, or country.");
    }

    let centroidLat: number | undefined;
    let centroidLon: number | undefined;

    // Try Geoapify geocode if key is available
    const geoapifyKey = process.env.GEOAPIFY_API_KEY;
    if (geoapifyKey && geoapifyKey.length >= 5 && !geoapifyKey.includes("your-geoapify")) {
      try {
        const geoResult = await geocodeLocation(locationQuery, geoapifyKey);
        if (geoResult && typeof geoResult.lat === "number" && typeof geoResult.lon === "number") {
          centroidLat = geoResult.lat;
          centroidLon = geoResult.lon;
        }
      } catch (err) {
        logger.info({ error: (err as any).message }, "Geoapify geocoding skipped, falling back to Nominatim");
      }
    }

    // Fall back to Nominatim OSM geocoding
    if (centroidLat === undefined || centroidLon === undefined) {
      const nomResult = await geocodeNominatim(locationQuery);
      if (nomResult) {
        centroidLat = nomResult.lat;
        centroidLon = nomResult.lon;
      }
    }

    if (centroidLat === undefined || centroidLon === undefined) {
      throw new Error(
        `Could not geocode location '${locationQuery}'. Please check the city or state spelling.`
      );
    }

    // 2. Calculate bounding box from centroid + radius
    const bbox = calculateBoundingBox(centroidLat, centroidLon, radiusKm);

    // 3. Resolve active release
    const release = await resolveOvertureRelease();

    // 4. Resolve buyer-type taxonomies and keywords
    const buyerTypes = input.buyerTypes && input.buyerTypes.length > 0
      ? input.buyerTypes
      : ["Wholesalers", "Showrooms", "Importers"];

    const taxonomiesSet = new Set<string>();
    const basicCategoriesSet = new Set<string>();
    const regexParts: string[] = [];

    for (const bt of buyerTypes) {
      const config = getOvertureBuyerTypeConfig(bt);
      config.taxonomies.forEach((t) => taxonomiesSet.add(t));
      config.basicCategories.forEach((b) => basicCategoriesSet.add(b));
      if (config.nameRegex) {
        // Strip out (?i) for combination
        const cleanRegex = config.nameRegex.replace(/^\(\?i\)/, "");
        regexParts.push(cleanRegex);
      }
    }

    const taxonomies = Array.from(taxonomiesSet);
    const basicCategories = Array.from(basicCategoriesSet);
    const combinedRegex = regexParts.length > 0 ? `(?i)(${regexParts.join("|")})` : undefined;

    // 5. Query Cache check (30-day TTL)
    const cacheKey = `overture:v2:${release}:${bbox.xmin},${bbox.ymin},${bbox.xmax},${bbox.ymax}:${buyerTypes.sort().join(",")}:${excludeBrands}:${requireWebsiteOrPhone}:${limit}`;
    const cachedLeads = await getCachedQuery(cacheKey);

    if (Array.isArray(cachedLeads)) {
      logger.info(
        { cacheKey, count: cachedLeads.length },
        "Query cache hit for Overture Maps discovery, returning cached results"
      );
      for (const lead of cachedLeads) {
        yield lead;
      }
      return;
    }

    // 6. Build parameterized DuckDB SQL query
    const { sql, binds } = buildOvertureSql({
      release,
      bbox: {
        xmin: bbox.xmin,
        xmax: bbox.xmax,
        ymin: bbox.ymin,
        ymax: bbox.ymax,
      },
      country,
      minConfidence,
      excludeBrands,
      requireWebsiteOrPhone,
      taxonomies,
      basicCategories,
      nameRegex: combinedRegex,
      limit,
    });

    logger.info(
      {
        provider: "overture",
        release,
        radiusKm: bbox.radiusKm,
        centroid: bbox.centroid,
        buyerTypesCount: buyerTypes.length,
      },
      "Executing Overture Maps DuckDB query against S3 GeoParquet..."
    );

    let rows: OvertureRawRow[] = [];
    try {
      rows = await executeDuckDBQuery(sql, binds);
    } catch (err: any) {
      const msg = err.message || String(err);
      if (msg.includes("timed out")) {
        throw new Error(
          `Overture search timed out. S3 response was slow for radius ${radiusKm}km. Try reducing the radius to 15km or selecting fewer buyer types.`
        );
      }
      if (msg.includes("Application Control") || msg.includes("policy has blocked")) {
        throw new Error(
          `DuckDB S3 extension (httpfs) was blocked by Windows Application Control policy. Allow ./data/duckdb_extensions/v2.0.0/windows_amd64/httpfs.duckdb_extension in Windows Security, or switch providers to Geoapify / Google Places.`
        );
      }
      if (msg.includes("httpfs") || msg.includes("Failed to create directory") || msg.includes("blocked")) {
        throw new Error(
          `DuckDB S3 extension loading error: ${msg}. Check project write permissions for ./data/duckdb_extensions.`
        );
      }
      throw new Error(`Overture Places query failed: ${msg}`);
    }

    // 7. Map rows to RawLead and cache results
    const mappedLeads: RawLead[] = [];
    for (const row of rows) {
      const lead = mapOvertureRowToLead(row, country);
      mappedLeads.push(lead);
      yield lead;
    }

    await setCachedQuery(cacheKey, mappedLeads, OVERTURE_CACHE_TTL_MS);
    logger.info(
      { provider: "overture", rowsFound: rows.length, leadsYielded: mappedLeads.length },
      "Overture Maps discovery query completed and cached for 30 days."
    );
  }
}
