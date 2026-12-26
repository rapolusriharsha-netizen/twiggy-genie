import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { createSyncFn } from "synckit";

// Preserve the existing synchronous, single-instance checkout critical section.
export function openDatabase() {
  if (process.env.REQUIRE_POSTGRES === "1" && !process.env.DATABASE_URL)
    throw Error("Postgres is required but DATABASE_URL is missing");
  const test = process.env.DB === ":memory:";
  if (test && process.env.TEST_PG !== "1") return new DatabaseSync(":memory:");
  if (!test && !process.env.DATABASE_URL)
    return new DatabaseSync(process.env.DB || "twiggy.db");
  const query = createSyncFn(
    fileURLToPath(new URL("./postgres.worker.mjs", import.meta.url)),
  );
  function execute(statement, params = []) {
    try {
      return query(statement, params);
    } catch {
      throw new Error("Database unavailable. Please retry.");
    }
  }
  return {
    exec: (statement) => execute(statement),
    prepare: (statement) => ({
      run: (...params) => execute(statement, params),
      get: (...params) => execute(statement, params).rows[0],
      all: (...params) => execute(statement, params).rows,
    }),
  };
}
