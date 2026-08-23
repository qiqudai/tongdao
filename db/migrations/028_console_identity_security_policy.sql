ALTER TABLE console_user
  ADD COLUMN mfa_required BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN password_changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN mfa_reset_at TIMESTAMPTZ;

CREATE TABLE console_security_policy (
  policy_key VARCHAR(32) PRIMARY KEY CHECK (policy_key = 'default'),
  password_expiry_reminder_days INTEGER NOT NULL DEFAULT 90
    CHECK (password_expiry_reminder_days BETWEEN 0 AND 3650),
  max_concurrent_sessions INTEGER NOT NULL DEFAULT 0
    CHECK (max_concurrent_sessions BETWEEN 0 AND 10000),
  updated_by_user_id UUID REFERENCES console_user(id) ON DELETE RESTRICT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO console_security_policy (
  policy_key,
  password_expiry_reminder_days,
  max_concurrent_sessions
) VALUES ('default', 90, 0);
