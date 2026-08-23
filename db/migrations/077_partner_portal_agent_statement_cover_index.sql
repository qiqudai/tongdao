-- The agent daily tree is a range aggregation over frozen agent earnings.  Keep
-- the read on the agent/time index and avoid heap reads for status and income.
CREATE INDEX payment_order_agent_statement_cover_idx
  ON payment_order (agent_id, created_at, merchant_id)
  INCLUDE (order_status, agent_operating_fee_fen)
  WHERE agent_id IS NOT NULL;
