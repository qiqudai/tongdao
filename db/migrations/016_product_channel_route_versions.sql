CREATE TABLE product_channel_route_version (
  id UUID PRIMARY KEY,
  product_id UUID NOT NULL REFERENCES product(id) ON DELETE RESTRICT,
  merchant_id UUID REFERENCES merchant(id) ON DELETE RESTRICT,
  supplier_connection_version_id UUID NOT NULL REFERENCES supplier_connection_version(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK (version > 0),
  priority INTEGER NOT NULL CHECK (priority BETWEEN 0 AND 10000),
  weight INTEGER NOT NULL CHECK (weight BETWEEN 1 AND 10000),
  status VARCHAR(24) NOT NULL CHECK (status IN ('draft', 'published', 'rejected')),
  created_by_user_id UUID NOT NULL REFERENCES console_user(id) ON DELETE RESTRICT,
  published_by_user_id UUID REFERENCES console_user(id) ON DELETE RESTRICT,
  published_at TIMESTAMPTZ,
  rejected_by_user_id UUID REFERENCES console_user(id) ON DELETE RESTRICT,
  rejected_at TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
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

CREATE UNIQUE INDEX product_channel_route_version_scope_key
  ON product_channel_route_version (
    product_id,
    COALESCE(merchant_id, '00000000-0000-0000-0000-000000000000'::uuid),
    supplier_connection_version_id,
    version
  );

CREATE INDEX product_channel_route_published_idx
  ON product_channel_route_version (product_id, merchant_id, priority ASC, version DESC)
  WHERE status = 'published';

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

CREATE TRIGGER product_channel_route_version_immutable
  BEFORE UPDATE OR DELETE ON product_channel_route_version
  FOR EACH ROW EXECUTE FUNCTION enforce_product_channel_route_immutability();
