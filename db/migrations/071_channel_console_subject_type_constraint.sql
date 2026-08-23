-- `001_control_identity_and_lifecycle.sql` created a separate enum-like
-- subject-type CHECK in addition to the later scope CHECK.  Migration 070
-- replaced only the scope check; remove the legacy check before re-applying
-- the complete four-subject invariant.
ALTER TABLE console_user DROP CONSTRAINT IF EXISTS console_user_subject_type_check;
ALTER TABLE console_user DROP CONSTRAINT IF EXISTS console_user_subject_scope_check;

ALTER TABLE console_user
  ADD CONSTRAINT console_user_subject_scope_check CHECK (
    (subject_type = 'platform'
      AND merchant_id IS NULL AND agent_id IS NULL AND channel_partner_id IS NULL)
    OR (subject_type = 'merchant'
      AND merchant_id IS NOT NULL AND agent_id IS NULL AND channel_partner_id IS NULL)
    OR (subject_type = 'agent'
      AND merchant_id IS NULL AND agent_id IS NOT NULL AND channel_partner_id IS NULL)
    OR (subject_type = 'channel'
      AND merchant_id IS NULL AND agent_id IS NULL AND channel_partner_id IS NOT NULL)
  ) NOT VALID;
