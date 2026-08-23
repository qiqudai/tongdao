ALTER TABLE payment_channel_account_version
  ADD COLUMN operating_rate_bps INTEGER NOT NULL DEFAULT 0
  CHECK (operating_rate_bps BETWEEN 0 AND 10000);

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
    OR NEW.operating_rate_bps IS DISTINCT FROM OLD.operating_rate_bps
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
