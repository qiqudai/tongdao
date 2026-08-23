INSERT INTO permission (code, display_name) VALUES
  ('merchant:finance:read', 'Read own immutable merchant finance entries')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, 'merchant:finance:read'
FROM role
WHERE role.code = 'merchant.owner'
ON CONFLICT DO NOTHING;
