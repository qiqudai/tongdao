ALTER TABLE console_security_policy
  DROP CONSTRAINT console_security_policy_updated_by_user_id_fkey;

INSERT INTO console_security_policy (
  policy_key,
  password_expiry_reminder_days,
  max_concurrent_sessions
) VALUES ('default', 90, 0)
ON CONFLICT (policy_key) DO NOTHING;
