-- A bare IP protects the inbound merchant API source.  A DNS name plus port
-- is an explicit callback-target policy; it is not used as a reverse-DNS
-- identity assertion for an incoming request.
CREATE TABLE merchant_app_network_allowlist (
  id UUID PRIMARY KEY,
  app_id UUID NOT NULL REFERENCES merchant_app(id) ON DELETE RESTRICT,
  entry_kind VARCHAR(32) NOT NULL CHECK (entry_kind IN ('source_ip', 'callback_host_port')),
  source_ip INET,
  hostname VARCHAR(253),
  port INTEGER,
  created_by_user_id UUID NOT NULL REFERENCES console_user(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (entry_kind = 'source_ip' AND source_ip IS NOT NULL AND hostname IS NULL AND port IS NULL)
    OR
    (entry_kind = 'callback_host_port'
      AND source_ip IS NULL
      AND hostname IS NOT NULL
      AND hostname = lower(hostname)
      AND port BETWEEN 1 AND 65535)
  )
);

CREATE UNIQUE INDEX merchant_app_network_allowlist_source_ip_unique
  ON merchant_app_network_allowlist (app_id, source_ip)
  WHERE entry_kind = 'source_ip';

CREATE UNIQUE INDEX merchant_app_network_allowlist_callback_host_port_unique
  ON merchant_app_network_allowlist (app_id, hostname, port)
  WHERE entry_kind = 'callback_host_port';

CREATE INDEX merchant_app_network_allowlist_source_lookup_idx
  ON merchant_app_network_allowlist (app_id, source_ip)
  WHERE entry_kind = 'source_ip';

INSERT INTO permission (code, display_name) VALUES
  ('merchant:application:network:read', 'Read own merchant application network allowlist'),
  ('merchant:application:network:write', 'Manage own merchant application network allowlist')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code IN (
  'merchant:application:network:read',
  'merchant:application:network:write'
)
WHERE role.code = 'merchant.owner'
ON CONFLICT DO NOTHING;
