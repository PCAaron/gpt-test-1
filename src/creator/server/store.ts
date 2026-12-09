import "server-only";
import { Pool } from "pg";
import { CreatorError, emptyWorkspace, type Workspace } from "../domain";

let database: Pool | undefined;
function pool() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is missing.");
  database ??= new Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 3000,
    statement_timeout: 5000,
  });
  return database;
}

export async function readWorkspace(workspaceId: string): Promise<Workspace> {
  const result = await pool().query<{ state: Workspace }>(
    "SELECT state FROM creator_workspaces WHERE id = $1",
    [workspaceId],
  );
  return result.rows[0]?.state ?? emptyWorkspace();
}

export async function changeWorkspace<T>(
  workspaceId: string, action: string, update: (workspace: Workspace) => T,
): Promise<T> {
  const connection = await pool().connect();
  try {
    await connection.query("BEGIN");
    await connection.query(
      "INSERT INTO creator_workspaces (id, state) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [workspaceId, emptyWorkspace()],
    );
    const locked = await connection.query<{ state: Workspace; revision: string }>(
      "SELECT state, revision FROM creator_workspaces WHERE id = $1 FOR UPDATE",
      [workspaceId],
    );
    const { state, revision } = locked.rows[0];
    const result = update(state);
    const serialized = JSON.stringify(state);
    if (Buffer.byteLength(serialized) > 12_000_000) throw new CreatorError("工作区已达试用存储上限。");
    await connection.query(
      "UPDATE creator_workspaces SET state = $2, revision = revision + 1 WHERE id = $1",
      [workspaceId, serialized],
    );
    await connection.query(
      "INSERT INTO creator_audit (workspace_id, revision, action) VALUES ($1, $2, $3)",
      [workspaceId, (BigInt(revision) + 1n).toString(), action],
    );
    await connection.query("COMMIT");
    return result;
  } catch (error) {
    await connection.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
}

export async function reserveProviderCall(workspaceId: string, provider: string, dailyLimit: number): Promise<boolean> {
  const result = await pool().query(
    `INSERT INTO creator_provider_usage (workspace_id, provider, day, usage_count, last_request)
     VALUES ($1, $2, (now() AT TIME ZONE 'UTC')::date, 1, now())
     ON CONFLICT (workspace_id, provider, day) DO UPDATE SET
       usage_count = creator_provider_usage.usage_count + 1, last_request = now()
     WHERE creator_provider_usage.usage_count < $3
       AND creator_provider_usage.last_request <= now() - interval '20 seconds'
     RETURNING usage_count`,
    [workspaceId, provider, dailyLimit],
  );
  return result.rowCount === 1;
}
