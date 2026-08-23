-- Confirmed product rule: agents are first-level identities only.  Existing
-- imported rows are not rewritten by this compatibility migration, but every
-- new insert or parent change is rejected by the database itself.
ALTER TABLE agent
  ADD CONSTRAINT agent_parent_must_be_null CHECK (parent_agent_id IS NULL) NOT VALID;
