import { readFile } from "node:fs/promises";
import process from "node:process";
import pg from "pg";

for (const path of [".env", ".env.local"]) {
  try {
    process.loadEnvFile(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");

const client = new pg.Client({ connectionString: process.env.CREATOR_MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL });
try {
  await client.connect();
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(25129742)");
  const migration = await readFile(new URL("../db/001_workspace.sql", import.meta.url), "utf8");
  await client.query(migration);
  await client.query("COMMIT");
  console.log("001_workspace applied.");
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  throw error;
} finally {
  await client.end();
}
