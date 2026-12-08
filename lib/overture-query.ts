import path from "path";
import { Worker } from "worker_threads";
import { getCachedQuery, setCachedQuery } from "./query-cache";
import { logger } from "./logger";

export const DEFAULT_OVERTURE_RELEASE = "2026-11-18.0";
const STAC_CATALOG_URL = "https://stac.overturemaps.org/catalog.json";
const RELEASE_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const DEFAULT_QUERY_TIMEOUT_MS = 120_000; // 120 seconds

export interface OvertureBoundingBox {
  xmin: number;
  xmax: number;
  ymin: number;
  ymax: number;
}

export interface OvertureQueryFilters {
  release?: string;
  bbox: OvertureBoundingBox;
  country?: string; // e.g. "US" or "United States"
  operatingStatus?: string; // default "open"
  minConfidence?: number; // default 0.5
  excludeBrands?: boolean; // default true
  requireWebsiteOrPhone?: boolean; // default true
  taxonomies?: string[];
  basicCategories?: string[];
  nameRegex?: string;
  limit?: number; // default 200, max 1000
}

export interface OvertureRawRow {
  id: string;
  company: string;
  website: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  postcode: string | null;
  country: string | null;
  xmin: number | null;
  ymin: number | null;
  confidence: number | null;
  basic_category: string | null;
  taxonomy_primary: string | null;
  brand_name: string | null;
  operating_status: string | null;
}

/**
 * Resolves the active Overture release string:
 * 1. OVERTURE_RELEASE environment variable if specified.
 * 2. 24h cached release from STAC catalog.
 * 3. Live STAC root catalog query: https://stac.overturemaps.org/catalog.json.
 * 4. Fallback to pinned stable release.
 */
export async function resolveOvertureRelease(): Promise<string> {
  const envRelease = process.env.OVERTURE_RELEASE?.trim();
  if (envRelease && envRelease.length > 5) {
    return envRelease;
  }

  const cacheKey = "overture:release:latest";
  const cached = await getCachedQuery(cacheKey);
  if (typeof cached === "string" && cached.length > 5) {
    return cached;
  }

  try {
    const res = await fetch(STAC_CATALOG_URL, {
      signal: AbortSignal.timeout(5000),
      headers: { Accept: "application/json" },
    });

    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.links)) {
        // Child links format: { rel: "child", href: "./2026-11-18.0/collection.json", title: "2026-11-18.0 Overture Release" }
        const releases: string[] = [];
        for (const link of data.links) {
          if (link.rel === "child" && link.title) {
            const m = link.title.match(/(\d{4}-\d{2}-\d{2}\.\d+)/);
            if (m) releases.push(m[1]);
          } else if (link.rel === "child" && link.href) {
            const m = link.href.match(/(\d{4}-\d{2}-\d{2}\.\d+)/);
            if (m) releases.push(m[1]);
          }
        }

        if (releases.length > 0) {
          releases.sort();
          const latest = releases[releases.length - 1];
          await setCachedQuery(cacheKey, latest, RELEASE_CACHE_TTL_MS);
          return latest;
        }
      }
    }
  } catch (err: any) {
    logger.info({ error: err.message }, "STAC catalog lookup failed, using fallback release");
  }

  return DEFAULT_OVERTURE_RELEASE;
}

/**
 * Builds a parameterized DuckDB SQL query for Overture Places.
 * Every dynamic filter uses ? placeholders to prevent SQL injection.
 */
export function buildOvertureSql(filters: OvertureQueryFilters): {
  sql: string;
  binds: any[];
} {
  const release = filters.release || DEFAULT_OVERTURE_RELEASE;
  const minConfidence = filters.minConfidence ?? 0.5;
  const operatingStatus = filters.operatingStatus ?? "open";
  const excludeBrands = filters.excludeBrands ?? true;
  const requireWebsiteOrPhone = filters.requireWebsiteOrPhone ?? true;
  const limit = Math.min(Math.max(filters.limit ?? 200, 1), 1000);

  const whereClauses: string[] = [];
  const binds: any[] = [];

  // Release path parameter
  binds.push(release);

  // 1. Spatial bounding box pushdown (optimizes Parquet row-group reading)
  whereClauses.push("bbox.xmin BETWEEN ? AND ?");
  binds.push(filters.bbox.xmin);
  binds.push(filters.bbox.xmax);

  whereClauses.push("bbox.ymin BETWEEN ? AND ?");
  binds.push(filters.bbox.ymin);
  binds.push(filters.bbox.ymax);

  // 2. Country filter (e.g. US or United States)
  if (filters.country) {
    const isUS =
      filters.country.toLowerCase() === "us" ||
      filters.country.toLowerCase() === "usa" ||
      filters.country.toLowerCase() === "united states";
    if (isUS) {
      whereClauses.push("(addresses[1].country = ? OR addresses[1].country = ? OR addresses[1].country IS NULL)");
      binds.push("US");
      binds.push("United States");
    } else {
      whereClauses.push("(addresses[1].country = ? OR addresses[1].country IS NULL)");
      binds.push(filters.country);
    }
  }

  // 3. Operating status filter
  whereClauses.push("(operating_status = ? OR operating_status IS NULL)");
  binds.push(operatingStatus);

  // 4. Confidence filter
  whereClauses.push("confidence >= ?");
  binds.push(minConfidence);

  // 5. Chain brand exclusion
  if (excludeBrands) {
    whereClauses.push("(brand IS NULL OR brand.names.primary IS NULL)");
  }

  // 6. Contact requirement (website or phone)
  if (requireWebsiteOrPhone) {
    whereClauses.push("(websites[1] IS NOT NULL OR phones[1] IS NOT NULL)");
  }

  // 7. Buyer-type matching: EITHER taxonomy matches OR basic_category matches OR name regex
  const buyerTypeConditions: string[] = [];

  if (filters.taxonomies && filters.taxonomies.length > 0) {
    const placeholders = filters.taxonomies.map(() => "?").join(", ");
    buyerTypeConditions.push(`taxonomy.primary IN (${placeholders})`);
    binds.push(...filters.taxonomies);
  }

  if (filters.basicCategories && filters.basicCategories.length > 0) {
    const placeholders = filters.basicCategories.map(() => "?").join(", ");
    buyerTypeConditions.push(`basic_category IN (${placeholders})`);
    binds.push(...filters.basicCategories);
  }

  if (filters.nameRegex && filters.nameRegex.trim()) {
    buyerTypeConditions.push("regexp_matches(names.primary, ?)");
    binds.push(filters.nameRegex.trim());
  }

  if (buyerTypeConditions.length > 0) {
    whereClauses.push(`(${buyerTypeConditions.join(" OR ")})`);
  }

  // Limit parameter
  binds.push(limit);

  const sql = `
SELECT * FROM (
  SELECT 
    id,
    names.primary AS company,
    websites[1] AS website,
    phones[1] AS phone,
    emails[1] AS email,
    addresses[1].freeform AS address,
    addresses[1].locality AS city,
    addresses[1].region AS state,
    addresses[1].postcode AS postcode,
    addresses[1].country AS country,
    bbox.xmin AS xmin,
    bbox.ymin AS ymin,
    confidence,
    basic_category,
    taxonomy.primary AS taxonomy_primary,
    brand.names.primary AS brand_name,
    operating_status
  FROM read_parquet(
    's3://overturemaps-us-west-2/release/' || ? || '/theme=places/type=place/*'
  )
  WHERE ${whereClauses.join("\n    AND ")}
  LIMIT ?
) AS overture_candidates
ORDER BY (website IS NOT NULL) DESC, confidence DESC;
`.trim();

  return { sql, binds };
}

export type QueryExecutor = (
  sql: string,
  binds: any[],
  timeoutMs?: number
) => Promise<OvertureRawRow[]>;

let customExecutor: QueryExecutor | null = null;
let persistentWorker: Worker | null = null;
let workerQueue: Promise<void> = Promise.resolve();

/**
 * Allows unit tests to mock DuckDB execution without network or native bindings.
 */
export function setMockQueryExecutor(executor: QueryExecutor | null): void {
  customExecutor = executor;
}

function getEffectiveQueryTimeoutMs(explicitTimeout?: number): number {
  if (typeof explicitTimeout === "number" && explicitTimeout > 0) {
    return explicitTimeout;
  }
  const envVal = Number(process.env.OVERTURE_QUERY_TIMEOUT_MS);
  if (Number.isFinite(envVal) && envVal >= 5000) {
    return envVal;
  }
  return DEFAULT_QUERY_TIMEOUT_MS;
}

function resetPersistentWorker(): void {
  if (persistentWorker) {
    persistentWorker.terminate().catch(() => {});
    persistentWorker = null;
  }
}

/**
 * Runs DuckDB queries in a persistent worker thread (preserving S3 HTTP & Parquet
 * metadata caches across cities), never on the Next.js request thread.
 * Enforces per-query timeout (default 120s) and memory/thread bounds.
 */
export async function executeDuckDBQuery(
  sql: string,
  binds: any[],
  timeoutMs?: number
): Promise<OvertureRawRow[]> {
  const effectiveTimeout = getEffectiveQueryTimeoutMs(timeoutMs);

  if (customExecutor) {
    return customExecutor(sql, binds, effectiveTimeout);
  }

  const runTask = () =>
    new Promise<OvertureRawRow[]>((resolve, reject) => {
      const workerPath = path.resolve(process.cwd(), "lib", "overture-worker.mjs");
      const extDir = path.resolve(process.cwd(), "data", "duckdb_extensions");
      const queryId = `query-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      let settled = false;
      let worker: Worker;

      try {
        if (!persistentWorker) {
          persistentWorker = new Worker(workerPath);
          persistentWorker.unref();
        }
        worker = persistentWorker;
      } catch (err: any) {
        reject(new Error(`Failed to spawn Overture DuckDB worker: ${err.message}`));
        return;
      }

      const cleanupListeners = () => {
        clearTimeout(timer);
        worker.off("message", onMessage);
        worker.off("error", onError);
        worker.off("exit", onExit);
      };

      const onMessage = (msg: any) => {
        if (msg?.id !== queryId || settled) return;
        settled = true;
        cleanupListeners();
        if (msg.success) {
          resolve(msg.rows || []);
        } else {
          reject(new Error(`Overture DuckDB query failed: ${msg.error}`));
        }
      };

      const onError = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanupListeners();
        resetPersistentWorker();
        reject(new Error(`Overture worker thread error: ${err.message}`));
      };

      const onExit = (code: number) => {
        if (settled) return;
        settled = true;
        cleanupListeners();
        persistentWorker = null;
        if (code !== 0) {
          reject(new Error(`Overture worker thread exited with code ${code}`));
        } else {
          reject(new Error("Overture worker thread exited unexpectedly"));
        }
      };

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanupListeners();
        resetPersistentWorker();
        reject(
          new Error(
            `Overture DuckDB query timed out after ${Math.round(
              effectiveTimeout / 1000
            )}s. Try searching a smaller radius or more specific buyer type.`
          )
        );
      }, effectiveTimeout);

      worker.on("message", onMessage);
      worker.on("error", onError);
      worker.on("exit", onExit);

      worker.postMessage({
        id: queryId,
        sql,
        binds,
        extDir,
      });
    });

  // Serialize queries against the persistent worker so metadata caches are shared safely
  const resultPromise = workerQueue.then(runTask, runTask);
  workerQueue = resultPromise.then(
    () => undefined,
    () => undefined
  );
  return resultPromise;
}
