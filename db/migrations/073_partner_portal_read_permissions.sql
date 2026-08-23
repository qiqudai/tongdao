INSERT INTO permission (code, display_name) VALUES
  ('agent:finance:read', 'Read own agent finance entries'),
  ('agent:rate:read', 'Read own agent rates')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code IN ('agent:finance:read', 'agent:rate:read')
WHERE role.code = 'agent.owner'
ON CONFLICT DO NOTHING;
