ALTER TABLE console_user
  ADD COLUMN display_name VARCHAR(160);

CREATE OR REPLACE FUNCTION enforce_user_role_subject_type()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  assigned_user_subject_type VARCHAR(24);
  assigned_role_subject_type VARCHAR(24);
BEGIN
  SELECT subject_type INTO assigned_user_subject_type
  FROM console_user
  WHERE id = NEW.user_id;

  SELECT subject_type INTO assigned_role_subject_type
  FROM role
  WHERE id = NEW.role_id;

  IF assigned_user_subject_type IS NULL OR assigned_role_subject_type IS NULL THEN
    RETURN NEW;
  END IF;

  IF assigned_user_subject_type <> assigned_role_subject_type THEN
    RAISE EXCEPTION 'A console user can only receive a role for the same subject type'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER user_role_enforce_subject_type
BEFORE INSERT OR UPDATE OF user_id, role_id ON user_role
FOR EACH ROW EXECUTE FUNCTION enforce_user_role_subject_type();

INSERT INTO permission (code, display_name) VALUES
  ('audit:read', 'Read immutable audit events'),
  ('channel:approve', 'Approve channel configuration'),
  ('channel:configure', 'Configure channels and suppliers'),
  ('channel:read', 'Read channels and suppliers'),
  ('merchant:read', 'Read merchants'),
  ('order:read', 'Read payment orders'),
  ('product:approve', 'Approve product pricing'),
  ('product:configure', 'Configure products and pricing'),
  ('product:read', 'Read products and pricing'),
  ('security:mfa:reset', 'Reset console MFA'),
  ('security:policy:read', 'Read console security policy'),
  ('security:policy:write', 'Update console security policy'),
  ('security:role:read', 'Read platform roles'),
  ('security:user:read', 'Read platform users'),
  ('security:user:write', 'Manage platform users and role assignments'),
  ('settlement:destination:approve', 'Approve settlement destinations'),
  ('settlement:destination:configure', 'Configure settlement destinations'),
  ('settlement:read', 'Read settlements'),
  ('settlement:refund:write', 'Record settlement reversals'),
  ('settlement:transfer:confirm', 'Confirm external settlement transfers'),
  ('settlement:transfer:record', 'Record external settlement transfers')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role (id, code, display_name, subject_type) VALUES
  ('00000000-0000-7000-8000-000000000001', 'platform.super_admin', '超管', 'platform'),
  ('00000000-0000-7000-8000-000000000002', 'platform.operations', '运维', 'platform'),
  ('00000000-0000-7000-8000-000000000003', 'platform.finance', '财务', 'platform'),
  ('00000000-0000-7000-8000-000000000004', 'platform.customer_support', '客服', 'platform'),
  ('00000000-0000-7000-8000-000000000005', 'platform.shareholder', '股东（只读）', 'platform')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code IN (
  'audit:read',
  'channel:approve',
  'channel:configure',
  'channel:read',
  'merchant:read',
  'order:read',
  'product:approve',
  'product:configure',
  'product:read',
  'security:mfa:reset',
  'security:policy:read',
  'security:policy:write',
  'security:role:read',
  'security:user:read',
  'security:user:write',
  'settlement:destination:approve',
  'settlement:destination:configure',
  'settlement:read',
  'settlement:refund:write',
  'settlement:transfer:confirm',
  'settlement:transfer:record'
)
WHERE role.code = 'platform.super_admin'
ON CONFLICT DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code IN (
  'channel:configure',
  'channel:read',
  'merchant:read',
  'order:read',
  'product:configure',
  'product:read',
  'security:mfa:reset',
  'security:policy:read',
  'security:role:read',
  'security:user:read',
  'security:user:write',
  'settlement:read'
)
WHERE role.code = 'platform.operations'
ON CONFLICT DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code IN (
  'merchant:read',
  'order:read',
  'settlement:destination:approve',
  'settlement:destination:configure',
  'settlement:read',
  'settlement:refund:write',
  'settlement:transfer:confirm',
  'settlement:transfer:record'
)
WHERE role.code = 'platform.finance'
ON CONFLICT DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code IN ('merchant:read', 'order:read')
WHERE role.code = 'platform.customer_support'
ON CONFLICT DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code IN ('merchant:read', 'order:read', 'settlement:read')
WHERE role.code = 'platform.shareholder'
ON CONFLICT DO NOTHING;
