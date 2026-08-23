-- A first-level agent is created and administered only by platform operators.
-- The agent hierarchy remains immutable after creation; this role contains
-- only the tenant/tree-scoped read capabilities exposed by the agent portal.
INSERT INTO permission (code, display_name) VALUES
  ('agent:read', 'Read platform agent directory'),
  ('agent:write', 'Onboard platform agents'),
  ('agent:subagent:read', 'Read subordinate agents'),
  ('agent:merchant:read', 'Read scoped merchants'),
  ('agent:order:read', 'Read scoped orders'),
  ('agent:statistics:read', 'Read scoped operational statistics')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role (id, code, display_name, subject_type) VALUES
  ('00000000-0000-7000-8000-000000000007', 'agent.owner', '代理管理员', 'agent')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code IN (
  'agent:subagent:read',
  'agent:merchant:read',
  'agent:order:read',
  'agent:statistics:read'
)
WHERE role.code = 'agent.owner'
ON CONFLICT DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code IN ('agent:read', 'agent:write')
WHERE role.code IN ('platform.super_admin', 'platform.operations')
ON CONFLICT DO NOTHING;
