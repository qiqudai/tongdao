CREATE TABLE payment_channel (
  id UUID PRIMARY KEY,
  supplier_id UUID NOT NULL REFERENCES supplier(id) ON DELETE RESTRICT,
  channel_code VARCHAR(64) NOT NULL UNIQUE,
  display_name VARCHAR(160) NOT NULL,
  external_channel_code VARCHAR(96) NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('active', 'suspended', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX payment_channel_supplier_status_idx
  ON payment_channel (supplier_id, status, channel_code);

CREATE TABLE payment_channel_account (
  id UUID PRIMARY KEY,
  channel_id UUID NOT NULL REFERENCES payment_channel(id) ON DELETE RESTRICT,
  account_code VARCHAR(64) NOT NULL,
  display_name VARCHAR(160) NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('active', 'suspended', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (channel_id, account_code)
);

CREATE INDEX payment_channel_account_channel_status_idx
  ON payment_channel_account (channel_id, status, account_code);

CREATE OR REPLACE FUNCTION all_fixed_amounts_positive(input_amounts BIGINT[])
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT COALESCE(bool_and(value > 0), false)
  FROM unnest(input_amounts) AS amount(value)
$$;

CREATE TABLE payment_channel_account_version (
  id UUID PRIMARY KEY,
  channel_account_id UUID NOT NULL REFERENCES payment_channel_account(id) ON DELETE RESTRICT,
  supplier_connection_version_id UUID NOT NULL REFERENCES supplier_connection_version(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK (version > 0),
  credential_ref VARCHAR(256) NOT NULL,
  amount_rule_type VARCHAR(16) NOT NULL CHECK (amount_rule_type IN ('fixed', 'range')),
  fixed_amounts_fen BIGINT[] NOT NULL DEFAULT '{}',
  min_amount_fen BIGINT,
  max_amount_fen BIGINT,
  cost_rate_bps INTEGER NOT NULL CHECK (cost_rate_bps BETWEEN 0 AND 10000),
  cost_fixed_fee_fen BIGINT NOT NULL CHECK (cost_fixed_fee_fen >= 0),
  status VARCHAR(24) NOT NULL CHECK (status IN ('draft', 'published', 'rejected')),
  created_by_user_id UUID NOT NULL REFERENCES console_user(id) ON DELETE RESTRICT,
  published_by_user_id UUID REFERENCES console_user(id) ON DELETE RESTRICT,
  published_at TIMESTAMPTZ,
  rejected_by_user_id UUID REFERENCES console_user(id) ON DELETE RESTRICT,
  rejected_at TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (channel_account_id, version),
  CHECK (
    (amount_rule_type = 'fixed'
      AND cardinality(fixed_amounts_fen) > 0
      AND all_fixed_amounts_positive(fixed_amounts_fen)
      AND min_amount_fen IS NULL
      AND max_amount_fen IS NULL)
    OR
    (amount_rule_type = 'range'
      AND cardinality(fixed_amounts_fen) = 0
      AND min_amount_fen IS NOT NULL AND min_amount_fen > 0
      AND max_amount_fen IS NOT NULL AND max_amount_fen >= min_amount_fen)
  ),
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

CREATE INDEX payment_channel_account_version_published_idx
  ON payment_channel_account_version (channel_account_id, version DESC)
  WHERE status = 'published';

CREATE OR REPLACE FUNCTION enforce_payment_channel_account_version_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payment channel account versions are retained as immutable audit evidence';
  END IF;

  IF OLD.status <> 'draft' THEN
    RAISE EXCEPTION 'published or rejected payment channel account versions are immutable';
  END IF;

  IF NEW.channel_account_id IS DISTINCT FROM OLD.channel_account_id
    OR NEW.supplier_connection_version_id IS DISTINCT FROM OLD.supplier_connection_version_id
    OR NEW.version IS DISTINCT FROM OLD.version
    OR NEW.credential_ref IS DISTINCT FROM OLD.credential_ref
    OR NEW.amount_rule_type IS DISTINCT FROM OLD.amount_rule_type
    OR NEW.fixed_amounts_fen IS DISTINCT FROM OLD.fixed_amounts_fen
    OR NEW.min_amount_fen IS DISTINCT FROM OLD.min_amount_fen
    OR NEW.max_amount_fen IS DISTINCT FROM OLD.max_amount_fen
    OR NEW.cost_rate_bps IS DISTINCT FROM OLD.cost_rate_bps
    OR NEW.cost_fixed_fee_fen IS DISTINCT FROM OLD.cost_fixed_fee_fen
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'payment channel account configuration is immutable; create a new version instead';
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

  RAISE EXCEPTION 'invalid payment channel account review transition';
END;
$$;

CREATE TRIGGER payment_channel_account_version_immutable
  BEFORE UPDATE OR DELETE ON payment_channel_account_version
  FOR EACH ROW EXECUTE FUNCTION enforce_payment_channel_account_version_immutability();
