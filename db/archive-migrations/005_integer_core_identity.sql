-- Archived order data keeps immutable order/application UUIDs, but merchant
-- and agent identities must match the live integer identity domain.  Do not
-- silently coerce a populated archive: an approved migration plan must first
-- clear or explicitly map legacy UUID identities.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cold_archive.payment_order WHERE merchant_id IS NOT NULL OR agent_id IS NOT NULL)
    OR EXISTS (SELECT 1 FROM cold_archive.order_event WHERE merchant_id IS NOT NULL) THEN
    RAISE EXCEPTION '005_integer_core_identity requires an empty cold archive identity domain';
  END IF;
END;
$$;

ALTER TABLE cold_archive.payment_order
  ALTER COLUMN merchant_id TYPE integer USING NULL::integer,
  ALTER COLUMN agent_id TYPE integer USING NULL::integer;

ALTER TABLE cold_archive.order_event
  ALTER COLUMN merchant_id TYPE integer USING NULL::integer;
