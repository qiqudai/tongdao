-- A rejection is a distinct, terminal finance outcome.  It is intentionally
-- separate from `exception`, which remains a manual investigation state and
-- never releases funds automatically.
ALTER TABLE settlement_application
  ADD COLUMN rejected_at TIMESTAMPTZ,
  ADD COLUMN rejected_by_user_id INTEGER REFERENCES console_user(id) ON DELETE RESTRICT,
  ADD COLUMN rejection_reason TEXT,
  ADD COLUMN rejection_internal_note TEXT;

ALTER TABLE settlement_application
  DROP CONSTRAINT settlement_application_state_check;

ALTER TABLE settlement_application
  ADD CONSTRAINT settlement_application_state_check
    CHECK (state IN (
      'pending_approval',
      'approved',
      'manual_transfer_confirmed',
      'cancelled',
      'exception',
      'rejected'
    )),
  ADD CONSTRAINT settlement_application_rejected_fact_check
    CHECK (
      (state = 'rejected') = (
        rejected_at IS NOT NULL
        AND rejected_by_user_id IS NOT NULL
        AND rejection_reason IS NOT NULL
      )
    ),
  ADD CONSTRAINT settlement_application_rejection_reason_length_check
    CHECK (rejection_reason IS NULL OR char_length(btrim(rejection_reason)) BETWEEN 5 AND 500),
  ADD CONSTRAINT settlement_application_rejection_internal_note_length_check
    CHECK (rejection_internal_note IS NULL OR char_length(btrim(rejection_internal_note)) BETWEEN 1 AND 1000);

-- The first accepted rejection is permanent: it cannot be reopened and neither
-- the merchant-visible reason nor the platform-only note can be overwritten.
CREATE OR REPLACE FUNCTION enforce_settlement_application_rejection_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.state = 'rejected' THEN
    RAISE EXCEPTION 'rejected settlement applications are immutable';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER settlement_application_rejection_immutable
  BEFORE UPDATE OR DELETE ON settlement_application
  FOR EACH ROW EXECUTE FUNCTION enforce_settlement_application_rejection_immutability();

INSERT INTO permission (code, display_name) VALUES
  ('settlement:application:reject', 'Reject pending settlement applications')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code = 'settlement:application:reject'
WHERE role.code IN ('platform.super_admin', 'platform.finance')
ON CONFLICT DO NOTHING;
