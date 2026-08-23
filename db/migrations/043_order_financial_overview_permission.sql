-- Financial order aggregates are intentionally narrower than ordinary order
-- catalogue access: only super administrators, finance, and shareholders may
-- read them. Shareholders receive no write permission.
INSERT INTO permission (code, display_name) VALUES
  ('order:financial:read', 'Read payment financial aggregates')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code = 'order:financial:read'
WHERE role.code IN ('platform.super_admin', 'platform.finance', 'platform.shareholder')
ON CONFLICT DO NOTHING;
