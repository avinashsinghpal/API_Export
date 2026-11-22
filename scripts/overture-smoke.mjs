#!/usr/bin/env node

/**
 * Overture Maps Places Smoke Test Script
 *
 * Runs a standalone DuckDB GeoParquet query over public S3 (us-west-2)
 * for gift shops in Portland, OR (radius 5km, limit 10).
 *
 * Usage:
 *   node scripts/overture-smoke.mjs
 */

import { Worker } from "worker_threads";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

const DEFAULT_RELEASE = "2026-11-18.0";
const release = process.env.OVERTURE_RELEASE || DEFAULT_RELEASE;

// Portland, OR centroid
const centroidLat = 45.5152;
const centroidLon = -122.6784;
const radiusKm = 5;

// Calculate Bounding Box for spatial pushdown
const latDelta = radiusKm / 111.0;
const lonDelta = radiusKm / (111.0 * Math.cos((centroidLat * Math.PI) / 180.0));
const bbox = {
  xmin: centroidLon - lonDelta,
  xmax: centroidLon + lonDelta,
  ymin: centroidLat - latDelta,
  ymax: centroidLat + latDelta,
};

const extDir = path.resolve(projectRoot, "data", "duckdb_extensions");
if (!fs.existsSync(extDir)) {
  fs.mkdirSync(extDir, { recursive: true });
}

console.log("=================================================");
console.log("  Overture Maps Places - DuckDB Smoke Test");
console.log("=================================================");
console.log(`📍 Location: Portland, Oregon (Centroid: ${centroidLat}, ${centroidLon})`);
console.log(`🔍 Radius: ${radiusKm} km`);
console.log(`📦 Bounding Box: [${bbox.xmin.toFixed(4)}, ${bbox.ymin.toFixed(4)}, ${bbox.xmax.toFixed(4)}, ${bbox.ymax.toFixed(4)}]`);
console.log(`📅 Overture Release: ${release}`);
console.log(`⚙️  DuckDB S3 Region: us-west-2 (Anonymous, No API key)`);
console.log("-------------------------------------------------");
console.log("Connecting to S3 GeoParquet via worker thread...");

const sql = `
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
FROM read_parquet('s3://overturemaps-us-west-2/release/' || ? || '/theme=places/type=place/*', filename=true, hive_partitioning=1)
WHERE
  bbox.xmin BETWEEN ? AND ?
  AND bbox.ymin BETWEEN ? AND ?
  AND addresses[1].country IN ('US', 'USA')
  AND operating_status = 'open'
  AND confidence >= 0.5
  AND brand.names.primary IS NULL
  AND (websites[1] IS NOT NULL OR phones[1] IS NOT NULL)
  AND (
    taxonomy.primary = 'gift_shop'
    OR basic_category = 'gift_shop'
    OR regexp_matches(names.primary, '(?i)(gift|souvenir|bazaar|boutique|handicraft)')
  )
ORDER BY
  CASE WHEN websites[1] IS NOT NULL THEN 0 ELSE 1 END,
  confidence DESC
LIMIT 10;
`;

const binds = [
  release,
  bbox.xmin,
  bbox.xmax,
  bbox.ymin,
  bbox.ymax,
];

const startTime = Date.now();

async function runSmokeTest() {
  const workerPath = path.resolve(projectRoot, "lib", "overture-worker.mjs");
  const worker = new Worker(workerPath);

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      worker.terminate();
      reject(new Error("Overture smoke query timed out after 120s. Check network connection to AWS S3 us-west-2."));
    }, 120000);

    worker.on("message", (msg) => {
      clearTimeout(timeout);
      worker.terminate();
      if (msg.success) {
        resolve(msg.rows);
      } else {
        reject(new Error(msg.error));
      }
    });

    worker.on("error", (err) => {
      clearTimeout(timeout);
      worker.terminate();
      reject(err);
    });

    worker.postMessage({
      id: "smoke-run",
      sql,
      binds,
      extDir,
    });
  });
}

try {
  const rows = await runSmokeTest();
  const elapsedSeconds = ((Date.now() - startTime) / 1000).toFixed(2);

  console.log(`\n✅ Query Succeeded in ${elapsedSeconds}s!`);
  console.log(`📊 Total Places Found: ${rows.length}`);

  if (rows.length > 0) {
    console.log(`📋 Columns returned: ${Object.keys(rows[0]).join(", ")}\n`);
    console.log("Top 3 Sample Results:");
    rows.slice(0, 3).forEach((r, idx) => {
      console.log(`  [${idx + 1}] ${r.company}`);
      console.log(`      Website:    ${r.website || "(none)"}`);
      console.log(`      Phone:      ${r.phone || "(none)"}`);
      console.log(`      Address:    ${r.address || `${r.city || "Portland"}, ${r.state || "OR"}`}`);
      console.log(`      Taxonomy:   ${r.taxonomy_primary || r.basic_category || "N/A"}`);
      console.log(`      Confidence: ${(r.confidence * 100).toFixed(0)}%`);
      console.log("");
    });
  } else {
    console.log("ℹ️  No places matched in this 5km bbox. Try increasing radius or adjusting release.");
  }

  console.log("-------------------------------------------------");
  console.log("Attribution: Places data © Overture Maps Foundation contributors (CDLA Permissive 2.0)");
  console.log("-------------------------------------------------");
  process.exit(0);
} catch (err) {
  const elapsedSeconds = ((Date.now() - startTime) / 1000).toFixed(2);
  console.error(`\n❌ Smoke Test Failed after ${elapsedSeconds}s:`);
  console.error(`   ${err.message}`);
  console.error("\nTroubleshooting Guidance:");
  console.error(" 1. Network: DuckDB requires outbound HTTPS access to overturemaps-us-west-2.s3.amazonaws.com.");
  console.error(" 2. Extensions: Verify write permissions for ./data/duckdb_extensions.");
  console.error(" 3. Memory/Timeout: Set OVERTURE_QUERY_TIMEOUT_MS or OVERTURE_MAX_MEMORY in .env.local.");
  process.exit(1);
}
