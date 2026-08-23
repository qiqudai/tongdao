ALTER TABLE console_user
  ADD COLUMN mfa_status VARCHAR(32) NOT NULL DEFAULT 'disabled'
    CHECK (mfa_status IN ('disabled', 'enrollment_pending', 'enabled')),
  ADD COLUMN mfa_secret_ciphertext BYTEA,
  ADD COLUMN mfa_secret_iv BYTEA,
  ADD COLUMN mfa_secret_tag BYTEA,
  ADD COLUMN mfa_encryption_key_id VARCHAR(64),
  ADD COLUMN mfa_enabled_at TIMESTAMPTZ;

ALTER TABLE console_user
  ADD CONSTRAINT console_user_totp_material_check CHECK (
    (mfa_status = 'disabled'
      AND mfa_secret_ciphertext IS NULL
      AND mfa_secret_iv IS NULL
      AND mfa_secret_tag IS NULL
      AND mfa_encryption_key_id IS NULL
      AND mfa_enabled_at IS NULL)
    OR (mfa_status = 'enrollment_pending'
      AND mfa_secret_ciphertext IS NOT NULL
      AND octet_length(mfa_secret_iv) = 12
      AND octet_length(mfa_secret_tag) = 16
      AND mfa_encryption_key_id IS NOT NULL
      AND mfa_enabled_at IS NULL)
    OR (mfa_status = 'enabled'
      AND mfa_secret_ciphertext IS NOT NULL
      AND octet_length(mfa_secret_iv) = 12
      AND octet_length(mfa_secret_tag) = 16
      AND mfa_encryption_key_id IS NOT NULL
      AND mfa_enabled_at IS NOT NULL)
  ) NOT VALID;

CREATE INDEX console_user_mfa_pending_idx
  ON console_user (mfa_status)
  WHERE mfa_status = 'enrollment_pending';
