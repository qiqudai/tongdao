-- A channel account version is the source of both the supplier cost and the
-- first-level agent operating fee.  Both values are immutable after publish
-- and are copied to each newly registered order.
ALTER TABLE payment_channel_account_version
  ADD COLUMN agent_operating_rate_bps INTEGER NOT NULL DEFAULT 0
    CHECK (agent_operating_rate_bps BETWEEN 0 AND 10000),
  ADD COLUMN agent_operating_fixed_fee_fen BIGINT NOT NULL DEFAULT 0
    CHECK (agent_operating_fixed_fee_fen >= 0);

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
    OR NEW.agent_operating_rate_bps IS DISTINCT FROM OLD.agent_operating_rate_bps
    OR NEW.agent_operating_fixed_fee_fen IS DISTINCT FROM OLD.agent_operating_fixed_fee_fen
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'payment channel account configuration is immutable; create a new version instead';
  END IF;
  IF NEW.status = 'published'
    AND NEW.published_by_user_id IS NOT NULL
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
    AND NEW.rejected_at IS NOT NULL
    AND NEW.rejection_reason IS NOT NULL THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'invalid payment channel account version state transition';
END;
$$;

-- Historical rows predate this accounting capability.  They remain readable
-- with NULL financial-cost snapshots; all orders written after this migration
-- have the full server-calculated snapshot below.
ALTER TABLE payment_order
  ADD COLUMN channel_supplier_cost_rate_bps INTEGER
    CHECK (channel_supplier_cost_rate_bps BETWEEN 0 AND 10000),
  ADD COLUMN channel_supplier_cost_fixed_fee_fen BIGINT
    CHECK (channel_supplier_cost_fixed_fee_fen >= 0),
  ADD COLUMN agent_operating_rate_bps INTEGER
    CHECK (agent_operating_rate_bps BETWEEN 0 AND 10000),
  ADD COLUMN agent_operating_fixed_fee_fen BIGINT
    CHECK (agent_operating_fixed_fee_fen >= 0),
  ADD COLUMN supplier_cost_fee_fen BIGINT
    CHECK (supplier_cost_fee_fen >= 0),
  ADD COLUMN agent_operating_fee_fen BIGINT
    CHECK (agent_operating_fee_fen >= 0),
  ADD COLUMN channel_total_cost_fen BIGINT
    CHECK (channel_total_cost_fen >= 0),
  ADD COLUMN platform_profit_fen BIGINT;

CREATE INDEX payment_order_paid_agent_financial_idx
  ON payment_order (merchant_id, updated_at, id)
  WHERE order_status = 'paid' AND agent_operating_fee_fen IS NOT NULL;

ALTER TABLE cold_data.payment_order
  ADD COLUMN channel_supplier_cost_rate_bps INTEGER,
  ADD COLUMN channel_supplier_cost_fixed_fee_fen BIGINT,
  ADD COLUMN agent_operating_rate_bps INTEGER,
  ADD COLUMN agent_operating_fixed_fee_fen BIGINT,
  ADD COLUMN supplier_cost_fee_fen BIGINT,
  ADD COLUMN agent_operating_fee_fen BIGINT,
  ADD COLUMN channel_total_cost_fen BIGINT,
  ADD COLUMN platform_profit_fen BIGINT;
