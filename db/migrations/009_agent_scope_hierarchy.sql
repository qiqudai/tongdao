CREATE TABLE agent (
  id UUID PRIMARY KEY,
  agent_no VARCHAR(64) NOT NULL UNIQUE,
  display_name VARCHAR(160) NOT NULL,
  parent_agent_id UUID REFERENCES agent(id) ON DELETE RESTRICT,
  status VARCHAR(24) NOT NULL CHECK (status IN ('active', 'suspended', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (parent_agent_id IS NULL OR parent_agent_id <> id)
);

CREATE INDEX agent_parent_agent_idx ON agent (parent_agent_id, agent_no);

CREATE OR REPLACE FUNCTION prevent_agent_hierarchy_cycle()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.parent_agent_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.parent_agent_id = NEW.id THEN
    RAISE EXCEPTION 'An agent cannot be its own parent';
  END IF;

  IF EXISTS (
    WITH RECURSIVE ancestors AS (
      SELECT id, parent_agent_id
      FROM agent
      WHERE id = NEW.parent_agent_id
      UNION ALL
      SELECT agent.id, agent.parent_agent_id
      FROM agent
      INNER JOIN ancestors ON agent.id = ancestors.parent_agent_id
    )
    SELECT 1 FROM ancestors WHERE id = NEW.id
  ) THEN
    RAISE EXCEPTION 'Agent hierarchy cannot contain a cycle';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER agent_prevent_hierarchy_cycle
BEFORE INSERT OR UPDATE OF parent_agent_id ON agent
FOR EACH ROW EXECUTE FUNCTION prevent_agent_hierarchy_cycle();

ALTER TABLE merchant ADD COLUMN agent_id UUID REFERENCES agent(id) ON DELETE RESTRICT;
CREATE INDEX merchant_agent_id_merchant_no_idx ON merchant (agent_id, merchant_no);

ALTER TABLE console_user ADD COLUMN agent_id UUID REFERENCES agent(id) ON DELETE RESTRICT;

ALTER TABLE console_user DROP CONSTRAINT console_user_check;
ALTER TABLE console_user
  ADD CONSTRAINT console_user_subject_scope_check CHECK (
    (subject_type = 'platform' AND merchant_id IS NULL AND agent_id IS NULL)
    OR (subject_type = 'merchant' AND merchant_id IS NOT NULL AND agent_id IS NULL)
    OR (subject_type = 'agent' AND merchant_id IS NULL AND agent_id IS NOT NULL)
  ) NOT VALID;

CREATE INDEX console_user_agent_id_idx ON console_user (agent_id) WHERE agent_id IS NOT NULL;
