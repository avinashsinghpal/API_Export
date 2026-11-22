import { parentPort } from "worker_threads";
import { DuckDBInstance } from "@duckdb/node-api";

if (parentPort) {
  parentPort.on("message", async (msg) => {
    const { id, sql, binds, extDir } = msg;
    try {
      const instance = await DuckDBInstance.create(":memory:");
      const conn = await instance.connect();

      if (extDir) {
        const cleanExtDir = extDir.replace(/\\/g, "/");
        await conn.run(`SET extension_directory = '${cleanExtDir}';`);
      }

      await conn.run("INSTALL httpfs;");
      await conn.run("LOAD httpfs;");
      await conn.run("SET s3_region = 'us-west-2';");
      await conn.run("SET threads = 4;");
      await conn.run("SET max_memory = '2GB';");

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
      parentPort.postMessage({
        id,
        success: false,
        error: err.message || String(err),
      });
    }
  });
}
