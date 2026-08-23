CREATE TABLE supplier (
  id UUID PRIMARY KEY,
  supplier_code VARCHAR(64) NOT NULL UNIQUE,
  display_name VARCHAR(160) NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('active', 'suspended', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE supplier_connection_version (
  id UUID PRIMARY KEY,
  supplier_id UUID NOT NULL REFERENCES supplier(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK (version > 0),
  credential_ref VARCHAR(256) NOT NULL,
  order_endpoint VARCHAR(2048) NOT NULL,
  query_endpoint VARCHAR(2048) NOT NULL,
  integration_profile JSONB NOT NULL CHECK (jsonb_typeof(integration_profile) = 'object'),
  profile_checksum CHAR(64) NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('draft', 'published', 'rejected')),
  created_by_user_id UUID NOT NULL REFERENCES console_user(id) ON DELETE RESTRICT,
  published_by_user_id UUID REFERENCES console_user(id) ON DELETE RESTRICT,
  published_at TIMESTAMPTZ,
  rejected_by_user_id UUID REFERENCES console_user(id) ON DELETE RESTRICT,
  rejected_at TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (supplier_id, version),
  CHECK (
    (status = 'draft'
      AND published_by_user_id IS NULL AND published_at IS NULL
      AND rejected_by_user_id IS NULL AND rejected_at IS NULL AND rejection_reason IS NULL)
    OR
    (status = 'published'
      AND published_by_user_id IS NOT NULL AND published_by_user_id <> created_by_user_id
      AND published_at IS NOT NULL
      AND rejected_by_user_id IS NULL AND rejected_at IS NULL AND rejection_reason IS NULL)
    OR
    (status = 'rejected'
      AND published_by_user_id IS NULL AND published_at IS NULL
      AND rejected_by_user_id IS NOT NULL AND rejected_by_user_id <> created_by_user_id
      AND rejected_at IS NOT NULL AND rejection_reason IS NOT NULL)
  )
);

CREATE INDEX supplier_connection_published_idx
  ON supplier_connection_version (supplier_id, version DESC)
  WHERE status = 'published';

CREATE OR REPLACE FUNCTION enforce_supplier_connection_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'supplier connection versions are retained as immutable audit evidence';
  END IF;

  IF OLD.status <> 'draft' THEN
    RAISE EXCEPTION 'published or rejected supplier connection versions are immutable';
  END IF;

  IF NEW.supplier_id IS DISTINCT FROM OLD.supplier_id
    OR NEW.version IS DISTINCT FROM OLD.version
    OR NEW.credential_ref IS DISTINCT FROM OLD.credential_ref
    OR NEW.order_endpoint IS DISTINCT FROM OLD.order_endpoint
    OR NEW.query_endpoint IS DISTINCT FROM OLD.query_endpoint
    OR NEW.integration_profile IS DISTINCT FROM OLD.integration_profile
    OR NEW.profile_checksum IS DISTINCT FROM OLD.profile_checksum
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'supplier connection configuration is immutable; create a new version instead';
  END IF;

  IF NEW.status = 'draft' THEN
    RAISE EXCEPTION 'a draft version cannot be rewritten';
  END IF;

  IF NEW.status = 'published'
    AND NEW.published_by_user_id IS NOT NULL
    AND NEW.published_by_user_id <> OLD.created_by_user_id
    AND NEW.published_at IS NOT NULL
    AND NEW.rejected_by_user_id IS NULL
    AND NEW.rejected_at IS NULL
    AND NEW.rejection_reason IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'rejected'
    AND NEW.published_by_user_id IS NULL
    AND NEW.published_at IS NULL
    AND NEW.rejected_by_user_id IS NOT NULL
    AND NEW.rejected_by_user_id <> OLD.created_by_user_id
    AND NEW.rejected_at IS NOT NULL
    AND NEW.rejection_reason IS NOT NULL THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'invalid supplier connection review transition';
END;
$$;

CREATE TRIGGER supplier_connection_version_immutable
  BEFORE UPDATE OR DELETE ON supplier_connection_version
  FOR EACH ROW EXECUTE FUNCTION enforce_supplier_connection_immutability();
