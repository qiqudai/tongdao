-- The product rule is explicit: only settlement is approved. Product, supplier,
-- channel, and route configuration remains versioned and immutable, but its
-- creator may publish it directly after the normal recent-MFA permission gate.
ALTER TABLE merchant_product_pricing_version
  DROP CONSTRAINT merchant_product_pricing_review_state_check;

ALTER TABLE merchant_product_pricing_version
  ADD CONSTRAINT merchant_product_pricing_direct_publish_state_check
  CHECK (
    (status = 'draft'
      AND created_by_user_id IS NOT NULL
      AND published_by_user_id IS NULL
      AND rejected_by_user_id IS NULL
      AND rejected_at IS NULL
      AND rejection_reason IS NULL)
    OR
    (status = 'published'
      AND created_by_user_id IS NOT NULL
      AND published_by_user_id IS NOT NULL
      AND rejected_by_user_id IS NULL
      AND rejected_at IS NULL
      AND rejection_reason IS NULL)
    OR
    (status = 'rejected'
      AND created_by_user_id IS NOT NULL
      AND published_by_user_id IS NULL
      AND rejected_by_user_id IS NOT NULL
      AND rejected_at IS NOT NULL
      AND rejection_reason IS NOT NULL)
  );

DO $$
DECLARE
  target_table REGCLASS;
  constraint_name TEXT;
BEGIN
  FOREACH target_table IN ARRAY ARRAY[
    'supplier_connection_version'::regclass,
    'payment_channel_account_version'::regclass,
    'product_channel_route_version'::regclass
  ] LOOP
    FOR constraint_name IN
      SELECT conname
      FROM pg_constraint
      WHERE conrelid = target_table
        AND contype = 'c'
        AND pg_get_constraintdef(oid) LIKE '%published_by_user_id <> created_by_user_id%'
    LOOP
      EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', target_table, constraint_name);
    END LOOP;
  END LOOP;
END;
$$;

ALTER TABLE supplier_connection_version
  ADD CONSTRAINT supplier_connection_version_direct_publish_state_check
  CHECK (
    (status = 'draft'
      AND published_by_user_id IS NULL AND published_at IS NULL
      AND rejected_by_user_id IS NULL AND rejected_at IS NULL AND rejection_reason IS NULL)
    OR
    (status = 'published'
      AND published_by_user_id IS NOT NULL AND published_at IS NOT NULL
      AND rejected_by_user_id IS NULL AND rejected_at IS NULL AND rejection_reason IS NULL)
    OR
    (status = 'rejected'
      AND published_by_user_id IS NULL AND published_at IS NULL
      AND rejected_by_user_id IS NOT NULL
      AND rejected_at IS NOT NULL AND rejection_reason IS NOT NULL)
  );

ALTER TABLE payment_channel_account_version
  ADD CONSTRAINT payment_channel_account_version_direct_publish_state_check
  CHECK (
    (status = 'draft'
      AND published_by_user_id IS NULL AND published_at IS NULL
      AND rejected_by_user_id IS NULL AND rejected_at IS NULL AND rejection_reason IS NULL)
    OR
    (status = 'published'
      AND published_by_user_id IS NOT NULL AND published_at IS NOT NULL
      AND rejected_by_user_id IS NULL AND rejected_at IS NULL AND rejection_reason IS NULL)
    OR
    (status = 'rejected'
      AND published_by_user_id IS NULL AND published_at IS NULL
      AND rejected_by_user_id IS NOT NULL
      AND rejected_at IS NOT NULL AND rejection_reason IS NOT NULL)
  );

ALTER TABLE product_channel_route_version
  ADD CONSTRAINT product_channel_route_version_direct_publish_state_check
  CHECK (
    (status = 'draft'
      AND published_by_user_id IS NULL AND published_at IS NULL
      AND rejected_by_user_id IS NULL AND rejected_at IS NULL AND rejection_reason IS NULL)
    OR
    (status = 'published'
      AND published_by_user_id IS NOT NULL AND published_at IS NOT NULL
      AND rejected_by_user_id IS NULL AND rejected_at IS NULL AND rejection_reason IS NULL)
    OR
    (status = 'rejected'
      AND published_by_user_id IS NULL AND published_at IS NULL
      AND rejected_by_user_id IS NOT NULL
      AND rejected_at IS NOT NULL AND rejection_reason IS NOT NULL)
  );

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
  RAISE EXCEPTION 'invalid supplier connection state transition';
END;
$$;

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

CREATE OR REPLACE FUNCTION enforce_product_channel_route_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'product channel route versions are retained as immutable audit evidence';
  END IF;
  IF OLD.status <> 'draft' THEN
    RAISE EXCEPTION 'published or rejected product channel route versions are immutable';
  END IF;
  IF NEW.product_id IS DISTINCT FROM OLD.product_id
    OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
    OR NEW.supplier_connection_version_id IS DISTINCT FROM OLD.supplier_connection_version_id
    OR NEW.channel_account_version_id IS DISTINCT FROM OLD.channel_account_version_id
    OR NEW.version IS DISTINCT FROM OLD.version
    OR NEW.priority IS DISTINCT FROM OLD.priority
    OR NEW.weight IS DISTINCT FROM OLD.weight
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'product channel route configuration is immutable; create a new version instead';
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
  RAISE EXCEPTION 'invalid product channel route state transition';
END;
$$;
