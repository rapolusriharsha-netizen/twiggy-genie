import { runAsWorker } from "synckit";
import pg from "pg";
const testing = process.env.DB === ":memory:" && process.env.TEST_PG === "1";
const local = testing
  ? new (await import("@electric-sql/pglite")).PGlite()
  : null;
pg.types.setTypeParser(20, Number); // Millisecond timestamps and counts.
function connect() {
  const url = new URL(process.env.DATABASE_URL);
  url.search = "";
  return new pg.Pool({
    connectionString: url.href,
    ssl: { rejectUnauthorized: true },
    max: 1,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000,
    statement_timeout: 10000,
  });
}
const pool = testing ? null : connect();
pool?.on("error", () => console.warn("Idle database connection closed"));
let transaction;
runAsWorker(async (sql, params) => {
  let index = 0;
  const text = sql
    .replace(/PRAGMA foreign_keys=ON;/g, "")
    .replace(/\bINTEGER\b/g, "BIGINT")
    .replace(/BEGIN IMMEDIATE/g, "BEGIN ISOLATION LEVEL SERIALIZABLE")
    .replace(/\?/g, () => "$" + ++index)
    .replace(
      "INSERT OR REPLACE INTO preferences(uid,settings,since) VALUES($1,$2,$3)",
      "INSERT INTO preferences(uid,settings,since) VALUES($1,$2,$3) ON CONFLICT(uid) DO UPDATE SET settings=excluded.settings,since=excluded.since",
    )
    .replace("SET qty=qty+1", "SET qty=picks.qty+1");
  if (text.includes("CREATE TABLE")) {
    const tables = text.includes("parties") ? ["members", "picks"] : ["orders"];
    const schema =
      text +
      tables
        .map(
          (t) =>
            "ALTER TABLE " + t + " ADD COLUMN IF NOT EXISTS rowid BIGSERIAL;",
        )
        .join("");
    if (testing) await local.exec(schema);
    else await pool.query(schema);
    return {};
  }
  const begin = text.startsWith("BEGIN");
  const end = text === "COMMIT" || text === "ROLLBACK";
  if (begin && !testing) transaction = await pool.connect();
  try {
    const result = await (local || transaction || pool).query(text, params);
    return {
      rows: result.rows,
      changes: result.rowCount ?? result.affectedRows,
    };
  } catch (e) {
    if (testing) console.error(e.message);
    if (begin && transaction) {
      transaction.release(true);
      transaction = null;
    }
    throw e;
  } finally {
    if (end && transaction) {
      transaction.release();
      transaction = null;
    }
  }
});
