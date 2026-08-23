-- 041 blocks every new hierarchy write.  Do not silently re-parent historical
-- agents: a deployment with legacy child rows must stop and be remediated with
-- an explicitly approved data plan before this product rule is enabled.
ALTER TABLE agent
  VALIDATE CONSTRAINT agent_parent_must_be_null;
