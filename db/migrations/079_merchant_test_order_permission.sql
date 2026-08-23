INSERT INTO permission (code, display_name) VALUES
  ('merchant:order:test', 'Create merchant portal test orders')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code = 'merchant:order:test'
WHERE role.code = 'merchant.owner'
ON CONFLICT DO NOTHING;
