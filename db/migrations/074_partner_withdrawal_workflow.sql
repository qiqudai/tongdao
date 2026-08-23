CREATE TABLE partner_payout_destination (
  id UUID PRIMARY KEY,
  owner_type VARCHAR(24) NOT NULL CHECK (owner_type IN ('agent', 'channel_partner')),
  agent_id INTEGER REFERENCES agent(id) ON DELETE RESTRICT,
  channel_partner_id INTEGER REFERENCES channel_partner(id) ON DELETE RESTRICT,
  destination_ref TEXT NOT NULL CHECK (destination_ref ~ '^vault://[A-Za-z0-9._/-]{1,240}$'),
  destination_fingerprint CHAR(64) NOT NULL CHECK (destination_fingerprint ~ '^[0-9a-f]{64}$'),
  display_name VARCHAR(96) NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('published', 'disabled')),
  created_by_user_id INTEGER NOT NULL REFERENCES console_user(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (owner_type = 'agent' AND agent_id IS NOT NULL AND channel_partner_id IS NULL)
    OR (owner_type = 'channel_partner' AND agent_id IS NULL AND channel_partner_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX partner_payout_destination_agent_fingerprint_idx
  ON partner_payout_destination (agent_id, destination_fingerprint)
  WHERE agent_id IS NOT NULL;
CREATE UNIQUE INDEX partner_payout_destination_channel_fingerprint_idx
  ON partner_payout_destination (channel_partner_id, destination_fingerprint)
  WHERE channel_partner_id IS NOT NULL;
CREATE UNIQUE INDEX partner_payout_destination_agent_active_name_idx
  ON partner_payout_destination (agent_id, display_name)
  WHERE agent_id IS NOT NULL AND status = 'published';
CREATE UNIQUE INDEX partner_payout_destination_channel_active_name_idx
  ON partner_payout_destination (channel_partner_id, display_name)
  WHERE channel_partner_id IS NOT NULL AND status = 'published';

CREATE TABLE partner_withdrawal_application (
  id UUID PRIMARY KEY,
  owner_type VARCHAR(24) NOT NULL CHECK (owner_type IN ('agent', 'channel_partner')),
  agent_id INTEGER REFERENCES agent(id) ON DELETE RESTRICT,
  channel_partner_id INTEGER REFERENCES channel_partner(id) ON DELETE RESTRICT,
  withdrawal_no VARCHAR(96) NOT NULL,
  payout_destination_id UUID NOT NULL REFERENCES partner_payout_destination(id) ON DELETE RESTRICT,
  requested_amount_fen BIGINT NOT NULL CHECK (requested_amount_fen > 0),
  currency CHAR(3) NOT NULL CHECK (currency = 'CNY'),
  state VARCHAR(32) NOT NULL CHECK (state IN (
    'pending_approval', 'approved', 'manual_transfer_confirmed', 'cancelled', 'rejected'
  )),
  requested_by_user_id INTEGER NOT NULL REFERENCES console_user(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  approved_by_user_id INTEGER REFERENCES console_user(id) ON DELETE RESTRICT,
  manual_transfer_confirmed_at TIMESTAMPTZ,
  manual_transfer_confirmed_by_user_id INTEGER REFERENCES console_user(id) ON DELETE RESTRICT,
  cancelled_at TIMESTAMPTZ,
  cancelled_by_user_id INTEGER REFERENCES console_user(id) ON DELETE RESTRICT,
  cancellation_reason TEXT,
  rejected_at TIMESTAMPTZ,
  rejected_by_user_id INTEGER REFERENCES console_user(id) ON DELETE RESTRICT,
  rejection_reason TEXT,
  rejection_internal_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (owner_type = 'agent' AND agent_id IS NOT NULL AND channel_partner_id IS NULL)
    OR (owner_type = 'channel_partner' AND agent_id IS NULL AND channel_partner_id IS NOT NULL)
  ),
  CHECK ((approved_at IS NULL) = (approved_by_user_id IS NULL)),
  CHECK (state NOT IN ('approved', 'manual_transfer_confirmed') OR (approved_at IS NOT NULL AND approved_by_user_id IS NOT NULL)),
  CHECK ((state = 'manual_transfer_confirmed') = (
    approved_at IS NOT NULL AND approved_by_user_id IS NOT NULL
    AND manual_transfer_confirmed_at IS NOT NULL AND manual_transfer_confirmed_by_user_id IS NOT NULL
  )),
  CHECK ((state = 'cancelled') = (
    cancelled_at IS NOT NULL AND cancelled_by_user_id IS NOT NULL AND cancellation_reason IS NOT NULL
  )),
  CHECK ((state = 'rejected') = (
    rejected_at IS NOT NULL AND rejected_by_user_id IS NOT NULL AND rejection_reason IS NOT NULL
  ) )
);

CREATE UNIQUE INDEX partner_withdrawal_application_agent_no_idx
  ON partner_withdrawal_application (agent_id, withdrawal_no)
  WHERE agent_id IS NOT NULL;
CREATE UNIQUE INDEX partner_withdrawal_application_channel_no_idx
  ON partner_withdrawal_application (channel_partner_id, withdrawal_no)
  WHERE channel_partner_id IS NOT NULL;
CREATE INDEX partner_withdrawal_application_agent_created_idx
  ON partner_withdrawal_application (agent_id, created_at DESC, id DESC)
  WHERE agent_id IS NOT NULL;
CREATE INDEX partner_withdrawal_application_channel_created_idx
  ON partner_withdrawal_application (channel_partner_id, created_at DESC, id DESC)
  WHERE channel_partner_id IS NOT NULL;

CREATE TABLE partner_external_payout_record (
  id UUID PRIMARY KEY,
  application_id UUID NOT NULL UNIQUE REFERENCES partner_withdrawal_application(id) ON DELETE RESTRICT,
  external_reference VARCHAR(160) NOT NULL,
  amount_fen BIGINT NOT NULL CHECK (amount_fen > 0),
  currency CHAR(3) NOT NULL CHECK (currency = 'CNY'),
  state VARCHAR(24) NOT NULL CHECK (state = 'human_confirmed'),
  recorded_by_user_id INTEGER NOT NULL REFERENCES console_user(id) ON DELETE RESTRICT,
  recorded_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO permission (code, display_name) VALUES
  ('agent:withdrawal:read', 'Read own agent withdrawals'),
  ('agent:withdrawal:write', 'Submit own agent withdrawals'),
  ('partner:withdrawal:read', 'Read partner withdrawals in operations'),
  ('partner:withdrawal:destination:configure', 'Configure partner payout destinations'),
  ('partner:withdrawal:approve', 'Approve partner withdrawals'),
  ('partner:withdrawal:cancel', 'Cancel partner withdrawals'),
  ('partner:withdrawal:reject', 'Reject partner withdrawals'),
  ('partner:withdrawal:transfer:confirm', 'Confirm partner external transfers')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code IN ('agent:withdrawal:read', 'agent:withdrawal:write')
WHERE role.code = 'agent.owner'
ON CONFLICT DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code IN (
  'partner:withdrawal:read', 'partner:withdrawal:destination:configure',
  'partner:withdrawal:approve', 'partner:withdrawal:cancel',
  'partner:withdrawal:reject', 'partner:withdrawal:transfer:confirm'
)
WHERE role.code IN ('platform.super_admin', 'platform.finance')
ON CONFLICT DO NOTHING;
