import { parentPort } from "worker_threads";
import { DuckDBInstance } from "@duckdb/node-api";

let cachedInstance = null;
let cachedConn = null;
let cachedExtDir = null;

function sanitizeMaxMemory(raw) {
  const clean = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  return /^\d+(MB|GB)$/.test(clean) ? clean : "2GB";
}

async function getDuckDBConnection(extDir) {
  const normalizedExtDir = extDir ? extDir.replace(/\\/g, "/") : null;

  if (cachedInstance && cachedConn && cachedExtDir === normalizedExtDir) {
    return cachedConn;
  }

  if (cachedConn) {
    try {
      cachedConn.closeSync();
    } catch {}
    cachedConn = null;
  }

  const instance = await DuckDBInstance.create(":memory:");
  const conn = await instance.connect();

  if (normalizedExtDir) {
    await conn.run(`SET extension_directory = '${normalizedExtDir}';`);
  }

  // Try loading httpfs directly first so we avoid hitting remote repo or triggering
  // unnecessary file writes / AV scans when the extension is already installed.
  try {
    await conn.run("LOAD httpfs;");
  } catch (loadErr) {
    const msg = loadErr?.message || String(loadErr);
    if (msg.includes("Application Control") || msg.includes("policy has blocked")) {
      throw loadErr;
    }
    if (msg.includes("not found") || msg.includes("Install it first")) {
      await conn.run("INSTALL httpfs;");
      await conn.run("LOAD httpfs;");
    } else {
      throw loadErr;
    }
  }

  await conn.run("SET s3_region = 'us-west-2';");
  await conn.run("SET enable_http_metadata_cache = true;");
  await conn.run("SET parquet_metadata_cache = true;");
  await conn.run("SET threads = 4;");
  await conn.run(`SET max_memory = '${sanitizeMaxMemory(process.env.OVERTURE_MAX_MEMORY)}';`);

  cachedInstance = instance;
  cachedConn = conn;
  cachedExtDir = normalizedExtDir;
  return cachedConn;
}

if (parentPort) {
  parentPort.on("message", async (msg) => {
    const { id, sql, binds, extDir } = msg;
    try {
      const conn = await getDuckDBConnection(extDir);

      const stmt = await conn.prepare(sql);
      if (Array.isArray(binds) && binds.length > 0) {
        for (let i = 0; i < binds.length; i++) {
          const val = binds[i];
          const idx = i + 1;
          if (val === null || val === undefined) {
            stmt.bindNull(idx);
          } else if (typeof val === "number") {
            if (Number.isInteger(val)) {
              stmt.bindInteger(idx, val);
            } else {
              stmt.bindDouble(idx, val);
            }
          } else if (typeof val === "boolean") {
            stmt.bindBoolean(idx, val);
          } else {
            stmt.bindVarchar(idx, String(val));
          }
        }
      }

      const reader = await stmt.runAndReadAll();
      const cols = reader.columnNames();
      const rawRows = reader.getRows();
      const rows = rawRows.map((r) => {
        const obj = {};
        for (let i = 0; i < cols.length; i++) {
          const v = r[i];
          obj[cols[i]] = typeof v === "bigint" ? Number(v) : v;
        }
        return obj;
      });

      parentPort.postMessage({ id, success: true, rows });
    } catch (err) {
      // Reset cached instance on connection/extension errors so future retries start clean
      cachedConn = null;
      cachedInstance = null;
      cachedExtDir = null;
      parentPort.postMessage({
        id,
        success: false,
        error: err.message || String(err),
      });
    }
  });
}
