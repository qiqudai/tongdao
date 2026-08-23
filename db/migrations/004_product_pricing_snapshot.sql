CREATE TABLE product (
  id UUID PRIMARY KEY,
  product_code VARCHAR(64) NOT NULL UNIQUE,
  display_name VARCHAR(160) NOT NULL,
  payment_method VARCHAR(64) NOT NULL,
  status VARCHAR(24) NOT NULL
    CHECK (status IN ('active', 'suspended', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE merchant_product (
  id UUID PRIMARY KEY,
  merchant_id UUID NOT NULL REFERENCES merchant(id),
  product_id UUID NOT NULL REFERENCES product(id),
  min_amount_fen BIGINT NOT NULL CHECK (min_amount_fen > 0),
  max_amount_fen BIGINT CHECK (max_amount_fen IS NULL OR max_amount_fen >= min_amount_fen),
  status VARCHAR(24) NOT NULL CHECK (status IN ('active', 'suspended', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (merchant_id, product_id)
);

CREATE INDEX merchant_product_active_idx
  ON merchant_product (merchant_id, product_id)
  WHERE status = 'active';

CREATE TABLE merchant_product_pricing_version (
  id UUID PRIMARY KEY,
  merchant_product_id UUID NOT NULL REFERENCES merchant_product(id),
  version INTEGER NOT NULL CHECK (version > 0),
  merchant_rate_bps INTEGER NOT NULL CHECK (merchant_rate_bps BETWEEN 0 AND 10000),
  merchant_fixed_fee_fen BIGINT NOT NULL DEFAULT 0 CHECK (merchant_fixed_fee_fen >= 0),
  rounding_mode VARCHAR(24) NOT NULL
    CHECK (rounding_mode IN ('floor', 'half_up', 'ceiling')),
  effective_from TIMESTAMPTZ NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('draft', 'published', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ,
  CHECK ((status = 'published') = (published_at IS NOT NULL)),
  UNIQUE (merchant_product_id, version),
  UNIQUE (merchant_product_id, effective_from)
);

CREATE INDEX merchant_product_pricing_lookup_idx
  ON merchant_product_pricing_version (merchant_product_id, effective_from DESC, version DESC)
  WHERE status = 'published';

CREATE OR REPLACE FUNCTION enforce_merchant_product_pricing_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.status = 'published' THEN
    RAISE EXCEPTION 'published merchant product pricing versions are immutable';
  END IF;

  IF TG_OP = 'DELETE' AND OLD.status <> 'draft' THEN
    RAISE EXCEPTION 'only draft merchant product pricing versions may be deleted';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER merchant_product_pricing_immutable
  BEFORE UPDATE OR DELETE ON merchant_product_pricing_version
  FOR EACH ROW EXECUTE FUNCTION enforce_merchant_product_pricing_immutability();

ALTER TABLE payment_order
  ADD COLUMN product_id UUID REFERENCES product(id),
  ADD COLUMN merchant_pricing_version_id UUID REFERENCES merchant_product_pricing_version(id),
  ADD COLUMN merchant_rate_bps INTEGER CHECK (merchant_rate_bps BETWEEN 0 AND 10000),
  ADD COLUMN merchant_fixed_fee_fen BIGINT CHECK (merchant_fixed_fee_fen >= 0),
  ADD COLUMN merchant_rounding_mode VARCHAR(24) CHECK (merchant_rounding_mode IN ('floor', 'half_up', 'ceiling')),
  ADD COLUMN merchant_fee_fen BIGINT CHECK (merchant_fee_fen >= 0),
  ADD COLUMN merchant_settlement_fen BIGINT CHECK (merchant_settlement_fen >= 0);

ALTER TABLE payment_order
  ADD CONSTRAINT payment_order_pricing_snapshot_required
  CHECK (
    product_id IS NOT NULL
    AND merchant_pricing_version_id IS NOT NULL
    AND merchant_rate_bps IS NOT NULL
    AND merchant_fixed_fee_fen IS NOT NULL
    AND merchant_rounding_mode IS NOT NULL
    AND merchant_fee_fen IS NOT NULL
    AND merchant_settlement_fen IS NOT NULL
  ) NOT VALID;

CREATE INDEX payment_order_product_created_idx
  ON payment_order (product_id, created_at DESC);
