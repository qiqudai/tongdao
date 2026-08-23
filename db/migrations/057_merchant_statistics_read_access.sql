INSERT INTO permission (code, display_name) VALUES
  ('merchant:statistics:read', 'Read own merchant operational statistics')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, 'merchant:statistics:read'
FROM role
WHERE role.code = 'merchant.owner'
ON CONFLICT DO NOTHING;
