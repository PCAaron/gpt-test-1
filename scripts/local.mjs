import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import process from "node:process";

const databasePassword = randomBytes(24).toString("hex");
const contents = [
  `DATABASE_URL=postgresql://creator:${databasePassword}@127.0.0.1:55432/creator`,
  `CREATOR_DB_PASSWORD=${databasePassword}`,
  `CREATOR_SESSION_SECRET=${randomBytes(32).toString("hex")}`,
  `CREATOR_STUDIO_ACCESS_KEY=${randomBytes(24).toString("hex")}`,
  "CREATOR_STUDIO_RSS_URL=https://hnrss.org/frontpage",
  "",
].join("\n");

function run(command, args) {
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run("docker", ["compose", "version"]);
try {
  writeFileSync(".env.local", contents, { flag: "wx", mode: 0o600 });
} catch (error) {
  if (error.code !== "EEXIST") throw error;
}
process.loadEnvFile(".env.local");
if (process.env.CREATOR_DB_PASSWORD) {
  run("docker", ["compose", "--env-file", ".env.local", "up", "-d", "--wait"]);
}
run(process.execPath, ["scripts/migrate.mjs"]);
console.log("Open http://127.0.0.1:3000. Workspace: studio. Read CREATOR_STUDIO_ACCESS_KEY in .env.local.");
run(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1"]);
