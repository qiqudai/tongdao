ALTER TABLE console_session ADD COLUMN mfa_verified_at TIMESTAMPTZ;

CREATE INDEX console_session_mfa_verified_idx
  ON console_session (user_id, mfa_verified_at DESC)
  WHERE revoked_at IS NULL AND mfa_verified_at IS NOT NULL;
