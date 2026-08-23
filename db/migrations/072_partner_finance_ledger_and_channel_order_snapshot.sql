-- Freeze the channel-partner beneficiary together with the selected channel
-- route.  Historical orders intentionally remain NULL: current channel
-- ownership cannot safely reconstruct an old beneficiary.
ALTER TABLE payment_order
  ADD COLUMN channel_partner_id INTEGER REFERENCES channel_partner(id) ON DELETE RESTRICT;

ALTER TABLE cold_data.payment_order
  ADD COLUMN channel_partner_id INTEGER;

CREATE INDEX payment_order_channel_partner_created_idx
  ON payment_order (channel_partner_id, created_at DESC, id DESC)
  WHERE channel_partner_id IS NOT NULL;

CREATE INDEX payment_order_channel_partner_paid_idx
  ON payment_order (channel_partner_id, paid_at DESC, id DESC)
  WHERE channel_partner_id IS NOT NULL AND order_status = 'paid';

-- Agents and channel partners share one append-only financial model.  The
-- owner columns remain real foreign keys; the XOR check prevents a row from
-- being redirected or attributed to two parties.
CREATE TABLE partner_withdrawable_balance (
  owner_type VARCHAR(24) NOT NULL CHECK (owner_type IN ('agent', 'channel_partner')),
  agent_id INTEGER REFERENCES agent(id) ON DELETE RESTRICT,
  channel_partner_id INTEGER REFERENCES channel_partner(id) ON DELETE RESTRICT,
  available_amount_fen BIGINT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (owner_type = 'agent' AND agent_id IS NOT NULL AND channel_partner_id IS NULL)
    OR (owner_type = 'channel_partner' AND agent_id IS NULL AND channel_partner_id IS NOT NULL)
  ),
  UNIQUE (owner_type, agent_id),
  UNIQUE (owner_type, channel_partner_id)
);

CREATE TABLE partner_finance_entry (
  id UUID PRIMARY KEY,
  owner_type VARCHAR(24) NOT NULL CHECK (owner_type IN ('agent', 'channel_partner')),
  agent_id INTEGER REFERENCES agent(id) ON DELETE RESTRICT,
  channel_partner_id INTEGER REFERENCES channel_partner(id) ON DELETE RESTRICT,
  entry_type VARCHAR(40) NOT NULL CHECK (entry_type IN (
    'collection_credit',
    'withdrawal_reserve_debit',
    'withdrawal_release_credit'
  )),
  signed_amount_fen BIGINT NOT NULL CHECK (signed_amount_fen <> 0),
  balance_before_fen BIGINT NOT NULL,
  balance_after_fen BIGINT NOT NULL,
  reference_type VARCHAR(40) NOT NULL CHECK (reference_type IN (
    'payment_order',
    'partner_withdrawal_application'
  )),
  reference_id UUID NOT NULL,
  reference_no VARCHAR(160),
  source_event_id UUID REFERENCES order_event(id) ON DELETE RESTRICT,
  idempotency_key VARCHAR(160) NOT NULL UNIQUE,
  description TEXT NOT NULL CHECK (char_length(description) BETWEEN 1 AND 500),
  occurred_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (owner_type = 'agent' AND agent_id IS NOT NULL AND channel_partner_id IS NULL)
    OR (owner_type = 'channel_partner' AND agent_id IS NULL AND channel_partner_id IS NOT NULL)
  ),
  CHECK (balance_after_fen = balance_before_fen + signed_amount_fen),
  UNIQUE (owner_type, reference_type, reference_id, entry_type),
  UNIQUE (owner_type, source_event_id)
);

CREATE INDEX partner_finance_entry_agent_occurred_idx
  ON partner_finance_entry (agent_id, occurred_at DESC, id DESC)
  WHERE agent_id IS NOT NULL;

CREATE INDEX partner_finance_entry_channel_partner_occurred_idx
  ON partner_finance_entry (channel_partner_id, occurred_at DESC, id DESC)
  WHERE channel_partner_id IS NOT NULL;

CREATE OR REPLACE FUNCTION forbid_partner_finance_entry_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'partner finance entries are immutable';
END;
$$;

CREATE TRIGGER partner_finance_entry_immutable
  BEFORE UPDATE OR DELETE ON partner_finance_entry
  FOR EACH ROW EXECUTE FUNCTION forbid_partner_finance_entry_mutation();
