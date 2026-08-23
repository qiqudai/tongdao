ALTER TABLE cold_archive.payment_order
  ADD COLUMN channel_supplier_cost_rate_bps INTEGER,
  ADD COLUMN channel_supplier_cost_fixed_fee_fen BIGINT,
  ADD COLUMN agent_operating_rate_bps INTEGER,
  ADD COLUMN agent_operating_fixed_fee_fen BIGINT,
  ADD COLUMN supplier_cost_fee_fen BIGINT,
  ADD COLUMN agent_operating_fee_fen BIGINT,
  ADD COLUMN channel_total_cost_fen BIGINT,
  ADD COLUMN platform_profit_fen BIGINT;
