-- Agent callbacks are trusted only when they originate from one of the exact
-- addresses recorded on the immutable connection version.  A network, CIDR or
-- wildcard is never a callback trust boundary.
CREATE OR REPLACE FUNCTION supplier_callback_source_ips_are_exact_hosts(input_addresses INET[])
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT COALESCE(bool_and(
    masklen(address) = CASE family(address) WHEN 4 THEN 32 WHEN 6 THEN 128 ELSE -1 END
  ), true)
  FROM unnest(input_addresses) AS source(address)
$$;

ALTER TABLE supplier_connection_version
  ADD COLUMN callback_source_ips INET[] NOT NULL DEFAULT '{}';

ALTER TABLE supplier_connection_version
  ADD CONSTRAINT supplier_connection_callback_source_ips_exact_hosts_check
  CHECK (
    cardinality(callback_source_ips) <= 32
    AND supplier_callback_source_ips_are_exact_hosts(callback_source_ips)
  ) NOT VALID;

CREATE INDEX supplier_connection_callback_source_ips_idx
  ON supplier_connection_version USING GIN (callback_source_ips);

-- Connection versions are immutable evidence, including their callback trust
-- boundary.  Changing an address requires a new draft version and a new
-- explicit enable operation.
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
    OR NEW.callback_source_ips IS DISTINCT FROM OLD.callback_source_ips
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

INSERT INTO permission (code, display_name)
VALUES ('channel:activate', 'Enable or suspend agent channels')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, 'channel:activate'
FROM role
WHERE role.code IN ('platform.super_admin', 'platform.operations')
ON CONFLICT DO NOTHING;
