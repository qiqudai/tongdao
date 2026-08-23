CREATE TABLE merchant_finance_entry (
  id UUID PRIMARY KEY,
  merchant_id INTEGER NOT NULL REFERENCES merchant(id) ON DELETE RESTRICT,
  entry_type VARCHAR(40) NOT NULL CHECK (entry_type IN (
    'collection_credit',
    'collection_refund_debit',
    'manual_credit',
    'manual_debit',
    'withdrawal_reserve_debit',
    'withdrawal_release_credit'
  )),
  signed_amount_fen BIGINT NOT NULL CHECK (signed_amount_fen <> 0),
  balance_before_fen BIGINT NOT NULL,
  balance_after_fen BIGINT NOT NULL,
  reference_type VARCHAR(40) NOT NULL CHECK (reference_type IN (
    'payment_order',
    'collection_refund',
    'merchant_manual_adjustment',
    'settlement_application'
  )),
  reference_id UUID NOT NULL,
  reference_no VARCHAR(160),
  source_event_id UUID,
  idempotency_key VARCHAR(160) NOT NULL UNIQUE,
  description TEXT NOT NULL CHECK (char_length(description) BETWEEN 1 AND 500),
  occurred_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (balance_after_fen = balance_before_fen + signed_amount_fen),
  UNIQUE (reference_type, reference_id, entry_type),
  UNIQUE (source_event_id)
);

CREATE INDEX merchant_finance_entry_merchant_occurred_idx
  ON merchant_finance_entry (merchant_id, occurred_at DESC, id DESC);

CREATE INDEX merchant_finance_entry_reference_idx
  ON merchant_finance_entry (reference_type, reference_id);

CREATE OR REPLACE FUNCTION forbid_merchant_finance_entry_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'merchant finance entries are immutable';
END;
$$;

CREATE TRIGGER merchant_finance_entry_immutable
  BEFORE UPDATE OR DELETE ON merchant_finance_entry
  FOR EACH ROW EXECUTE FUNCTION forbid_merchant_finance_entry_mutation();
