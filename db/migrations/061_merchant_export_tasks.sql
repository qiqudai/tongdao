-- Merchant exports are durable, tenant-scoped jobs.  Snapshot rows and the
-- temporary file object deliberately live in PostgreSQL until a production
-- object-store adapter is introduced; no URL or external storage reference is
-- fabricated by the application.
CREATE TABLE merchant_export_task (
  id UUID PRIMARY KEY,
  merchant_id INTEGER NOT NULL REFERENCES merchant(id) ON DELETE RESTRICT,
  created_by_user_id INTEGER NOT NULL REFERENCES console_user(id) ON DELETE RESTRICT,
  export_type VARCHAR(32) NOT NULL CHECK (export_type IN ('orders', 'finance_entries')),
  state VARCHAR(24) NOT NULL CHECK (state IN ('capturing', 'queued', 'processing', 'completed', 'failed', 'cancelled', 'revoked')),
  data_scope VARCHAR(32) NOT NULL CHECK (data_scope = 'live'),
  column_version VARCHAR(64) NOT NULL CHECK (column_version IN ('merchant-orders-v1', 'merchant-finance-entries-v1')),
  normalized_filters JSONB NOT NULL CHECK (jsonb_typeof(normalized_filters) = 'object'),
  as_of TIMESTAMPTZ NOT NULL,
  snapshot_hash CHAR(64) NOT NULL CHECK (snapshot_hash ~ '^[0-9a-f]{64}$'),
  snapshot_row_count BIGINT NOT NULL DEFAULT 0 CHECK (snapshot_row_count >= 0),
  failure_code VARCHAR(96),
  failure_message VARCHAR(500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  failed_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  CHECK ((state = 'processing') = (started_at IS NOT NULL)),
  CHECK ((state = 'completed') = (completed_at IS NOT NULL)),
  CHECK ((state = 'failed') = (failed_at IS NOT NULL AND failure_code IS NOT NULL AND failure_message IS NOT NULL)),
  CHECK ((state = 'cancelled') = (cancelled_at IS NOT NULL)),
  CHECK ((state = 'revoked') = (revoked_at IS NOT NULL))
);

-- This is intentionally across both export types: a merchant cannot use an
-- orders job plus a finance job to bypass the one-active-job capacity rule.
CREATE UNIQUE INDEX merchant_export_task_one_active_per_merchant_idx
  ON merchant_export_task (merchant_id)
  WHERE state IN ('capturing', 'queued', 'processing');

CREATE INDEX merchant_export_task_creator_created_idx
  ON merchant_export_task (created_by_user_id, created_at DESC);

CREATE INDEX merchant_export_task_queued_idx
  ON merchant_export_task (created_at ASC, id ASC)
  WHERE state = 'queued';

CREATE TABLE merchant_export_task_row (
  task_id UUID NOT NULL REFERENCES merchant_export_task(id) ON DELETE RESTRICT,
  row_index BIGINT NOT NULL CHECK (row_index > 0),
  row_data JSONB NOT NULL CHECK (jsonb_typeof(row_data) = 'object'),
  PRIMARY KEY (task_id, row_index)
);

CREATE TABLE merchant_export_file (
  task_id UUID PRIMARY KEY REFERENCES merchant_export_task(id) ON DELETE RESTRICT,
  content BYTEA NOT NULL,
  content_sha256 CHAR(64) NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  content_length_bytes BIGINT NOT NULL CHECK (content_length_bytes > 0),
  content_type VARCHAR(96) NOT NULL CHECK (content_type = 'text/csv; charset=utf-8'),
  filename VARCHAR(256) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ,
  CHECK (expires_at > created_at)
);

CREATE INDEX merchant_export_file_expiry_idx
  ON merchant_export_file (expires_at ASC)
  WHERE deleted_at IS NULL;

CREATE TABLE merchant_export_download_token (
  id UUID PRIMARY KEY,
  task_id UUID NOT NULL REFERENCES merchant_export_task(id) ON DELETE RESTRICT,
  issued_to_user_id INTEGER NOT NULL REFERENCES console_user(id) ON DELETE RESTRICT,
  issued_to_session_id UUID NOT NULL REFERENCES console_session(id) ON DELETE RESTRICT,
  token_hash CHAR(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  CHECK (expires_at > issued_at),
  CHECK (NOT (used_at IS NOT NULL AND revoked_at IS NOT NULL))
);

CREATE INDEX merchant_export_download_token_lookup_idx
  ON merchant_export_download_token (task_id, issued_to_user_id, issued_to_session_id)
  WHERE used_at IS NULL AND revoked_at IS NULL;

CREATE OR REPLACE FUNCTION enforce_merchant_export_task_snapshot_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'merchant export tasks are retained as audit evidence';
  END IF;

  IF NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
     OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
     OR NEW.export_type IS DISTINCT FROM OLD.export_type
     OR NEW.data_scope IS DISTINCT FROM OLD.data_scope
     OR NEW.column_version IS DISTINCT FROM OLD.column_version
     OR NEW.normalized_filters IS DISTINCT FROM OLD.normalized_filters
     OR NEW.as_of IS DISTINCT FROM OLD.as_of
     OR NEW.snapshot_hash IS DISTINCT FROM OLD.snapshot_hash
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'merchant export task snapshot is immutable';
  END IF;

  IF OLD.state <> 'capturing' AND NEW.snapshot_row_count IS DISTINCT FROM OLD.snapshot_row_count THEN
    RAISE EXCEPTION 'merchant export task snapshot row count is immutable after capture';
  END IF;
  IF OLD.state IN ('failed', 'cancelled', 'revoked') THEN
    RAISE EXCEPTION 'terminal merchant export tasks are immutable';
  END IF;
  IF OLD.state = 'completed' AND NEW.state <> 'revoked' THEN
    RAISE EXCEPTION 'completed merchant export tasks may only be revoked';
  END IF;
  IF OLD.state = 'capturing' AND NEW.state NOT IN ('capturing', 'queued', 'cancelled') THEN
    RAISE EXCEPTION 'capturing merchant export task transition is invalid';
  END IF;
  IF OLD.state = 'queued' AND NEW.state NOT IN ('processing', 'cancelled') THEN
    RAISE EXCEPTION 'queued merchant export task transition is invalid';
  END IF;
  IF OLD.state = 'processing' AND NEW.state NOT IN ('completed', 'failed', 'cancelled') THEN
    RAISE EXCEPTION 'processing merchant export task transition is invalid';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER merchant_export_task_snapshot_immutable
  BEFORE UPDATE OR DELETE ON merchant_export_task
  FOR EACH ROW EXECUTE FUNCTION enforce_merchant_export_task_snapshot_immutability();

CREATE OR REPLACE FUNCTION forbid_merchant_export_task_row_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'merchant export snapshot rows are immutable';
END;
$$;

CREATE TRIGGER merchant_export_task_row_immutable
  BEFORE UPDATE OR DELETE ON merchant_export_task_row
  FOR EACH ROW EXECUTE FUNCTION forbid_merchant_export_task_row_mutation();

CREATE OR REPLACE FUNCTION enforce_merchant_export_file_soft_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'merchant export files require recoverable deletion';
  END IF;
  IF NEW.task_id IS DISTINCT FROM OLD.task_id
     OR NEW.content IS DISTINCT FROM OLD.content
     OR NEW.content_sha256 IS DISTINCT FROM OLD.content_sha256
     OR NEW.content_length_bytes IS DISTINCT FROM OLD.content_length_bytes
     OR NEW.content_type IS DISTINCT FROM OLD.content_type
     OR NEW.filename IS DISTINCT FROM OLD.filename
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'merchant export file content is immutable';
  END IF;
  IF OLD.deleted_at IS NOT NULL OR NEW.deleted_at IS NULL THEN
    RAISE EXCEPTION 'merchant export file deletion is one-way';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER merchant_export_file_recoverable_delete
  BEFORE UPDATE OR DELETE ON merchant_export_file
  FOR EACH ROW EXECUTE FUNCTION enforce_merchant_export_file_soft_delete();

INSERT INTO permission (code, display_name) VALUES
  ('merchant:export:manage', 'Create and download own merchant exports')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code = 'merchant:export:manage'
WHERE role.code = 'merchant.owner'
ON CONFLICT DO NOTHING;
