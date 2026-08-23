-- The beneficiary is frozen when the order is registered.  A later merchant
-- ownership change must never redirect an already-earned channel agent fee.
ALTER TABLE payment_order
  ADD COLUMN agent_id UUID REFERENCES agent(id) ON DELETE RESTRICT;

CREATE INDEX payment_order_agent_paid_idx
  ON payment_order (agent_id, updated_at, id)
  WHERE order_status = 'paid' AND agent_id IS NOT NULL;

-- Direct backend configuration; the value is versioned by audit events and is
-- snapshotted on every generated settlement.  One yuan is the initial policy.
CREATE TABLE agent_settlement_policy (
  singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK (singleton),
  minimum_settlement_fen BIGINT NOT NULL CHECK (minimum_settlement_fen >= 1),
  updated_by_user_id UUID REFERENCES console_user(id) ON DELETE RESTRICT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO agent_settlement_policy (singleton, minimum_settlement_fen)
VALUES (true, 100)
ON CONFLICT (singleton) DO NOTHING;

-- A success callback creates exactly one immutable earning entry for the
-- merchant's frozen first-level agent.  No entry exists for zero agent fees.
CREATE TABLE agent_earning_entry (
  id UUID PRIMARY KEY,
  agent_id UUID NOT NULL REFERENCES agent(id) ON DELETE RESTRICT,
  source_order_id UUID NOT NULL UNIQUE REFERENCES payment_order_registry(order_id) ON DELETE RESTRICT,
  source_event_id UUID NOT NULL UNIQUE REFERENCES order_event(id) ON DELETE RESTRICT,
  amount_fen BIGINT NOT NULL CHECK (amount_fen > 0),
  occurred_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX agent_earning_entry_agent_occurred_idx
  ON agent_earning_entry (agent_id, occurred_at ASC, id ASC);

CREATE OR REPLACE FUNCTION forbid_agent_earning_entry_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'agent earning entries are immutable';
END;
$$;

CREATE TRIGGER agent_earning_entry_immutable
  BEFORE UPDATE OR DELETE ON agent_earning_entry
  FOR EACH ROW EXECUTE FUNCTION forbid_agent_earning_entry_mutation();

-- A nightly settlement represents all still-unsettled successful earnings up
-- to the prior Asia/Shanghai day.  Amounts below the configured minimum remain
-- available for the next run rather than being discarded.
CREATE TABLE agent_daily_settlement (
  id UUID PRIMARY KEY,
  agent_id UUID NOT NULL REFERENCES agent(id) ON DELETE RESTRICT,
  business_date DATE NOT NULL,
  period_started_at TIMESTAMPTZ NOT NULL,
  period_ended_at TIMESTAMPTZ NOT NULL,
  amount_fen BIGINT NOT NULL CHECK (amount_fen >= 1),
  earning_entry_count INTEGER NOT NULL CHECK (earning_entry_count >= 1),
  minimum_settlement_fen BIGINT NOT NULL CHECK (minimum_settlement_fen >= 1),
  currency CHAR(3) NOT NULL CHECK (currency = 'CNY'),
  state VARCHAR(32) NOT NULL CHECK (state IN ('pending_confirmation', 'confirmed')),
  generated_at TIMESTAMPTZ NOT NULL,
  confirmed_at TIMESTAMPTZ,
  confirmed_by_user_id UUID REFERENCES console_user(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (agent_id, business_date),
  CHECK (period_ended_at > period_started_at),
  CHECK (
    (state = 'pending_confirmation' AND confirmed_at IS NULL AND confirmed_by_user_id IS NULL)
    OR (state = 'confirmed' AND confirmed_at IS NOT NULL AND confirmed_by_user_id IS NOT NULL)
  )
);

CREATE INDEX agent_daily_settlement_agent_business_idx
  ON agent_daily_settlement (agent_id, business_date DESC, id DESC);
CREATE INDEX agent_daily_settlement_state_business_idx
  ON agent_daily_settlement (state, business_date DESC, id DESC);

CREATE TABLE agent_daily_settlement_entry (
  settlement_id UUID NOT NULL REFERENCES agent_daily_settlement(id) ON DELETE RESTRICT,
  earning_entry_id UUID NOT NULL UNIQUE REFERENCES agent_earning_entry(id) ON DELETE RESTRICT,
  PRIMARY KEY (settlement_id, earning_entry_id)
);

CREATE OR REPLACE FUNCTION forbid_agent_daily_settlement_entry_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'agent settlement entry links are immutable';
END;
$$;

CREATE TRIGGER agent_daily_settlement_entry_immutable
  BEFORE UPDATE OR DELETE ON agent_daily_settlement_entry
  FOR EACH ROW EXECUTE FUNCTION forbid_agent_daily_settlement_entry_mutation();

INSERT INTO permission (code, display_name) VALUES
  ('agent:settlement:read', 'Read agent settlements'),
  ('agent:settlement:configure', 'Configure agent settlement policy'),
  ('agent:settlement:run', 'Run due agent settlement generation'),
  ('agent:settlement:confirm', 'Confirm agent settlement')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code = 'agent:settlement:read'
WHERE role.code IN ('platform.super_admin', 'platform.finance', 'platform.shareholder', 'agent.owner')
ON CONFLICT DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code IN ('agent:settlement:configure', 'agent:settlement:run')
WHERE role.code IN ('platform.super_admin', 'platform.operations')
ON CONFLICT DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code = 'agent:settlement:confirm'
WHERE role.code IN ('platform.super_admin', 'platform.finance')
ON CONFLICT DO NOTHING;
