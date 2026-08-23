ALTER TABLE merchant_position_entry
  DROP CONSTRAINT merchant_position_entry_check;

ALTER TABLE merchant_position_entry
  DROP CONSTRAINT merchant_position_entry_entry_type_check;

ALTER TABLE merchant_position_entry
  ADD CONSTRAINT merchant_position_entry_entry_type_check
    CHECK (entry_type IN ('collection_settlement', 'collection_refund')),
  ADD CONSTRAINT merchant_position_entry_collection_balance_check
    CHECK (
      source_order_type = 'collection'
      AND position_side = 'platform_owes_merchant'
      AND (
        (entry_type = 'collection_settlement' AND signed_amount_fen > 0)
        OR (entry_type = 'collection_refund' AND signed_amount_fen < 0)
      )
    );

CREATE TABLE merchant_withdrawable_balance (
  merchant_id UUID PRIMARY KEY REFERENCES merchant(id) ON DELETE RESTRICT,
  available_amount_fen BIGINT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO merchant_withdrawable_balance (merchant_id, available_amount_fen, updated_at)
SELECT merchant_id, SUM(signed_amount_fen), now()
FROM merchant_position_entry
GROUP BY merchant_id;

CREATE TABLE merchant_payout_destination (
  id UUID PRIMARY KEY,
  merchant_id UUID NOT NULL REFERENCES merchant(id) ON DELETE RESTRICT,
  destination_ref TEXT NOT NULL CHECK (destination_ref ~ '^vault://[A-Za-z0-9._/-]{1,240}$'),
  destination_fingerprint CHAR(64) NOT NULL CHECK (destination_fingerprint ~ '^[0-9a-f]{64}$'),
  display_name VARCHAR(96) NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('active', 'disabled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (merchant_id, destination_fingerprint)
);

CREATE UNIQUE INDEX merchant_payout_destination_active_name_idx
  ON merchant_payout_destination (merchant_id, display_name)
  WHERE status = 'active';

CREATE TABLE settlement_application (
  id UUID PRIMARY KEY,
  merchant_id UUID NOT NULL REFERENCES merchant(id) ON DELETE RESTRICT,
  withdrawal_no VARCHAR(96) NOT NULL,
  payout_destination_id UUID NOT NULL REFERENCES merchant_payout_destination(id) ON DELETE RESTRICT,
  requested_amount_fen BIGINT NOT NULL CHECK (requested_amount_fen > 0),
  currency CHAR(3) NOT NULL CHECK (currency = 'CNY'),
  state VARCHAR(32) NOT NULL CHECK (state IN ('approved', 'manual_transfer_confirmed', 'cancelled', 'exception')),
  requested_by_user_id UUID NOT NULL REFERENCES console_user(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ NOT NULL,
  manual_transfer_confirmed_at TIMESTAMPTZ,
  manual_transfer_confirmed_by_user_id UUID REFERENCES console_user(id) ON DELETE RESTRICT,
  cancelled_at TIMESTAMPTZ,
  cancelled_by_user_id UUID REFERENCES console_user(id) ON DELETE RESTRICT,
  cancellation_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (merchant_id, withdrawal_no),
  CHECK (
    (state = 'manual_transfer_confirmed') = (
      manual_transfer_confirmed_at IS NOT NULL AND manual_transfer_confirmed_by_user_id IS NOT NULL
    )
  ),
  CHECK (
    (state = 'cancelled') = (
      cancelled_at IS NOT NULL AND cancelled_by_user_id IS NOT NULL AND cancellation_reason IS NOT NULL
    )
  )
);

CREATE INDEX settlement_application_merchant_created_idx
  ON settlement_application (merchant_id, created_at DESC);

CREATE TABLE external_payout_record (
  id UUID PRIMARY KEY,
  application_id UUID NOT NULL UNIQUE REFERENCES settlement_application(id) ON DELETE RESTRICT,
  recording_source VARCHAR(24) NOT NULL CHECK (recording_source IN ('manual', 'telegram')),
  source_event_id VARCHAR(160),
  external_reference VARCHAR(160) NOT NULL,
  amount_fen BIGINT NOT NULL CHECK (amount_fen > 0),
  currency CHAR(3) NOT NULL CHECK (currency = 'CNY'),
  state VARCHAR(24) NOT NULL CHECK (state IN ('recorded', 'human_confirmed')),
  recorded_by_user_id UUID REFERENCES console_user(id) ON DELETE RESTRICT,
  recorded_at TIMESTAMPTZ NOT NULL,
  human_confirmed_by_user_id UUID REFERENCES console_user(id) ON DELETE RESTRICT,
  human_confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((recording_source = 'manual') = (recorded_by_user_id IS NOT NULL)),
  CHECK ((state = 'human_confirmed') = (human_confirmed_by_user_id IS NOT NULL AND human_confirmed_at IS NOT NULL)),
  CHECK ((recording_source = 'telegram') = (source_event_id IS NOT NULL))
);

CREATE UNIQUE INDEX external_payout_record_source_event_idx
  ON external_payout_record (recording_source, source_event_id)
  WHERE source_event_id IS NOT NULL;

CREATE TABLE collection_refund_record (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES payment_order_registry(order_id) ON DELETE RESTRICT,
  merchant_id UUID NOT NULL REFERENCES merchant(id) ON DELETE RESTRICT,
  refund_reference VARCHAR(160) NOT NULL,
  refund_amount_fen BIGINT NOT NULL CHECK (refund_amount_fen > 0),
  merchant_debit_fen BIGINT NOT NULL CHECK (merchant_debit_fen > 0),
  order_event_id UUID NOT NULL UNIQUE REFERENCES order_event(id) ON DELETE RESTRICT,
  recorded_by_user_id UUID NOT NULL REFERENCES console_user(id) ON DELETE RESTRICT,
  recorded_at TIMESTAMPTZ NOT NULL,
  UNIQUE (order_id, refund_reference)
);

CREATE INDEX collection_refund_record_order_created_idx
  ON collection_refund_record (order_id, recorded_at ASC);
