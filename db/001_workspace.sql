CREATE TABLE IF NOT EXISTS creator_workspaces (
  id text PRIMARY KEY,
  state jsonb NOT NULL,
  revision bigint NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS creator_audit (
  workspace_id text NOT NULL REFERENCES creator_workspaces(id) ON DELETE CASCADE,
  revision bigint NOT NULL,
  action text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, revision)
);

CREATE TABLE IF NOT EXISTS creator_provider_usage (
  workspace_id text NOT NULL,
  provider text NOT NULL,
  day date NOT NULL,
  usage_count integer NOT NULL,
  last_request timestamptz NOT NULL,
  PRIMARY KEY (workspace_id, provider, day)
);
