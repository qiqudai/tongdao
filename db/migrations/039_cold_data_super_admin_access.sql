INSERT INTO permission (code, display_name) VALUES
  ('archive:cold:read', 'Query and recover permanent cold data')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, 'archive:cold:read'
FROM role
WHERE role.code = 'platform.super_admin'
ON CONFLICT DO NOTHING;
