import { getCachedQuery, setCachedQuery } from "./query-cache";
import { logger } from "./logger";

const NOMINATIM_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const RATE_LIMIT_DELAY_MS = 1050; // Nominatim policy: max 1 request/second
let lastNominatimRequestTime = 0;
let customNominatimResolver: ((query: string) => Promise<GeocodeCentroid | null>) | null = null;

export function setMockNominatimResolver(
  fn: ((query: string) => Promise<GeocodeCentroid | null>) | null
): void {
  customNominatimResolver = fn;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface GeocodeCentroid {
  lat: number;
  lon: number;
  city?: string;
  state?: string;
  country?: string;
  formatted?: string;
}

export interface BoundingBox {
  xmin: number;
  xmax: number;
  ymin: number;
  ymax: number;
  radiusKm: number;
  centroid: { lat: number; lon: number };
}

/**
 * Calculates geographic bounding box from centroid and radius in kilometers.
 * Standard spherical approximation:
 * 1 deg latitude ~= 111.32 km
 * 1 deg longitude ~= 111.32 * cos(lat) km
 */
export function calculateBoundingBox(
  lat: number,
  lon: number,
  radiusKm = 25
): BoundingBox {
  const clampedRadius = Math.max(1, Math.min(radiusKm, 100));
  const latDelta = clampedRadius / 111.32;
  // Guard against near-pole singularities
  const cosLat = Math.max(0.01, Math.cos((lat * Math.PI) / 180));
  const lonDelta = clampedRadius / (111.32 * cosLat);

  return {
    xmin: Number((lon - lonDelta).toFixed(6)),
    xmax: Number((lon + lonDelta).toFixed(6)),
    ymin: Number((lat - latDelta).toFixed(6)),
    ymax: Number((lat + latDelta).toFixed(6)),
    radiusKm: clampedRadius,
    centroid: { lat, lon },
  };
}

/**
 * Resolves location using OpenStreetMap Nominatim API when Geoapify key is not available.
 * Fully cached for 30 days and adheres to Nominatim usage policies (User-Agent & 1 req/s).
 */
export async function geocodeNominatim(
  locationQuery: string
): Promise<GeocodeCentroid | null> {
  const cleanQuery = locationQuery.trim();
  if (!cleanQuery) return null;

  if (customNominatimResolver) {
    return customNominatimResolver(cleanQuery);
  }

  const cacheKey = `nominatim:geocode:${cleanQuery.toLowerCase()}`;
  const cached = await getCachedQuery(cacheKey);
  if (cached && typeof cached === "object" && typeof cached.lat === "number") {
    return cached as GeocodeCentroid;
  }

  // Enforce 1 req/s rate limit
  const now = Date.now();
  const elapsed = now - lastNominatimRequestTime;
  if (elapsed < RATE_LIMIT_DELAY_MS) {
    await sleep(RATE_LIMIT_DELAY_MS - elapsed);
  }
  lastNominatimRequestTime = Date.now();

  const userAgent =
    process.env.CRAWLER_CONTACT_URL ||
    process.env.EXPORTER_EMAIL ||
    "ExportLeads-Discovery/1.0 (+https://exportleads.local; contact@exportleads.local)";

  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
    cleanQuery
  )}&format=json&addressdetails=1&limit=1`;

  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": userAgent,
        Accept: "application/json",
      },
    });

    if (!res.ok) {
      logger.warn({ status: res.status, query: cleanQuery }, "Nominatim geocoding failed");
      return null;
    }

    const data = await res.json();
    if (!Array.isArray(data) || data.length === 0) {
      return null;
    }

    const first = data[0];
    const lat = parseFloat(first.lat);
    const lon = parseFloat(first.lon);
    if (isNaN(lat) || isNaN(lon)) return null;

    const addr = first.address || {};
    const result: GeocodeCentroid = {
      lat,
      lon,
      city: addr.city || addr.town || addr.village || addr.county,
      state: addr.state,
      country: addr.country,
      formatted: first.display_name,
    };

    await setCachedQuery(cacheKey, result, NOMINATIM_CACHE_TTL_MS);
    return result;
  } catch (err: any) {
    logger.warn({ error: err.message, query: cleanQuery }, "Nominatim fetch error");
    return null;
  }
}
