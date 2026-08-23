ALTER TABLE merchant_app
  ADD COLUMN api_key_ciphertext BYTEA,
  ADD COLUMN api_key_iv BYTEA,
  ADD COLUMN api_key_tag BYTEA,
  ADD COLUMN api_key_encryption_key_id VARCHAR(64),
  ADD COLUMN signing_key_ciphertext BYTEA,
  ADD COLUMN signing_key_iv BYTEA,
  ADD COLUMN signing_key_tag BYTEA,
  ADD COLUMN signing_key_encryption_key_id VARCHAR(64),
  ADD COLUMN credential_version INTEGER NOT NULL DEFAULT 0 CHECK (credential_version >= 0),
  ADD COLUMN credentials_rotated_at TIMESTAMPTZ;

ALTER TABLE merchant_app
  ADD CONSTRAINT merchant_app_api_key_envelope_check CHECK (
    (api_key_ciphertext IS NULL
      AND api_key_iv IS NULL
      AND api_key_tag IS NULL
      AND api_key_encryption_key_id IS NULL)
    OR (api_key_ciphertext IS NOT NULL
      AND octet_length(api_key_iv) = 12
      AND octet_length(api_key_tag) = 16
      AND api_key_encryption_key_id IS NOT NULL)
  ) NOT VALID,
  ADD CONSTRAINT merchant_app_signing_key_envelope_check CHECK (
    (signing_key_ciphertext IS NULL
      AND signing_key_iv IS NULL
      AND signing_key_tag IS NULL
      AND signing_key_encryption_key_id IS NULL)
    OR (signing_key_ciphertext IS NOT NULL
      AND octet_length(signing_key_iv) = 12
      AND octet_length(signing_key_tag) = 16
      AND signing_key_encryption_key_id IS NOT NULL)
  ) NOT VALID;

INSERT INTO permission (code, display_name) VALUES
  ('merchant:write', 'Onboard and manage merchant accounts'),
  ('merchant:credential:read', 'Reveal merchant API and signing credentials'),
  ('merchant:credential:rotate', 'Rotate merchant API and signing credentials'),
  ('merchant:application:read', 'Read own merchant applications'),
  ('merchant:product:read', 'Read own merchant products'),
  ('merchant:order:read', 'Read own merchant orders'),
  ('merchant:payout:read', 'Read own merchant settlement records'),
  ('merchant:payout:write', 'Submit own merchant settlement applications')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role (id, code, display_name, subject_type) VALUES
  ('00000000-0000-7000-8000-000000000006', 'merchant.owner', '商户管理员', 'merchant')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code IN (
  'merchant:write',
  'merchant:credential:read',
  'merchant:credential:rotate'
)
WHERE role.code = 'platform.super_admin'
ON CONFLICT DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code IN ('merchant:write')
WHERE role.code = 'platform.operations'
ON CONFLICT DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code IN (
  'merchant:application:read',
  'merchant:product:read',
  'merchant:order:read',
  'merchant:payout:read',
  'merchant:payout:write'
)
WHERE role.code = 'merchant.owner'
ON CONFLICT DO NOTHING;
