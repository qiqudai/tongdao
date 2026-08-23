-- A merchant settlement request reserves its available balance first, then
-- requires a finance/super-admin approval.  This is the only approval flow
-- retained by the confirmed product rules.
ALTER TABLE settlement_application
  ADD COLUMN approved_by_user_id UUID REFERENCES console_user(id) ON DELETE RESTRICT;

ALTER TABLE settlement_application
  ALTER COLUMN approved_at DROP NOT NULL;

ALTER TABLE settlement_application
  DROP CONSTRAINT settlement_application_state_check;

ALTER TABLE settlement_application
  ADD CONSTRAINT settlement_application_state_check
    CHECK (state IN ('pending_approval', 'approved', 'manual_transfer_confirmed', 'cancelled', 'exception'));

INSERT INTO permission (code, display_name) VALUES
  ('settlement:application:approve', 'Approve settlement applications'),
  ('settlement:application:cancel', 'Cancel settlement applications within the control window')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code IN (
  'settlement:application:approve',
  'settlement:application:cancel'
)
WHERE role.code IN ('platform.super_admin', 'platform.finance')
ON CONFLICT DO NOTHING;

-- The former two-person external-transfer record/confirmation path conflicts
-- with the confirmed rule: finance or super-admin performs a single manual
-- confirmation with no voucher input.  Preserve historical records, but do
-- not leave a callable permission on the default roles.
DELETE FROM role_permission WHERE permission_code = 'settlement:transfer:record';
DELETE FROM permission WHERE code = 'settlement:transfer:record';
