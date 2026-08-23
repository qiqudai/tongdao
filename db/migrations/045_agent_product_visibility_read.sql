-- A first-level agent may inspect the operational product availability of its
-- directly assigned merchants. This deliberately excludes pricing, costs,
-- credentials, applications and all write capabilities.
INSERT INTO permission (code, display_name) VALUES
  ('agent:product:read', 'Read direct merchant product visibility')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code = 'agent:product:read'
WHERE role.code = 'agent.owner'
ON CONFLICT DO NOTHING;
