ALTER TABLE console_security_policy
  ADD COLUMN require_mfa_for_security_operations BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN require_mfa_for_network_allowlist BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN require_mfa_for_session_revocation BOOLEAN NOT NULL DEFAULT true;
