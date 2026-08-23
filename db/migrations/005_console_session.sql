CREATE TABLE console_session (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES console_user(id),
  token_hash CHAR(64) NOT NULL UNIQUE,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  source_ip INET,
  user_agent VARCHAR(512),
  CHECK (expires_at > issued_at)
);

CREATE INDEX console_session_active_user_idx
  ON console_session (user_id, expires_at DESC)
  WHERE revoked_at IS NULL;
