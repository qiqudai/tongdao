ALTER TABLE product_channel_route_version
  ADD COLUMN channel_account_version_id UUID REFERENCES payment_channel_account_version(id) ON DELETE RESTRICT;

ALTER TABLE product_channel_route_version
  ALTER COLUMN supplier_connection_version_id DROP NOT NULL;

ALTER TABLE product_channel_route_version
  ADD CONSTRAINT product_channel_route_source_required
  CHECK (
    (supplier_connection_version_id IS NULL) <> (channel_account_version_id IS NULL)
  ) NOT VALID;

DROP INDEX product_channel_route_version_scope_key;

CREATE UNIQUE INDEX product_channel_route_version_scope_key
  ON product_channel_route_version (
    product_id,
    COALESCE(merchant_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(supplier_connection_version_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(channel_account_version_id, '00000000-0000-0000-0000-000000000000'::uuid),
    version
  );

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

  RAISE EXCEPTION 'invalid product channel route review transition';
END;
$$;

ALTER TABLE payment_order
  ADD COLUMN selected_channel_account_version_id UUID REFERENCES payment_channel_account_version(id);

ALTER TABLE payment_order
  ADD CONSTRAINT payment_order_channel_account_snapshot_consistency
  CHECK (
    selected_channel_account_version_id IS NULL
    OR (
      selected_route_version_id IS NOT NULL
      AND selected_supplier_connection_version_id IS NOT NULL
      AND routing_snapshot IS NOT NULL
    )
  ) NOT VALID;

CREATE INDEX payment_order_selected_channel_account_created_idx
  ON payment_order (selected_channel_account_version_id, created_at DESC)
  WHERE selected_channel_account_version_id IS NOT NULL;
