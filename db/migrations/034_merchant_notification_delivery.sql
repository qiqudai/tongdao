-- A payment callback only proves that the upstream payment completed.  Merchant
-- notification is a separate, durable at-least-once delivery workflow.  The
-- mutable schedule owns leases/retries; attempt and result evidence is append
-- only so operations can explain every outbound request without retaining a
-- merchant's response body or signing secret.
CREATE TABLE merchant_notification_schedule (
  order_id UUID PRIMARY KEY REFERENCES payment_order_registry(order_id) ON DELETE RESTRICT,
  merchant_id UUID NOT NULL REFERENCES merchant(id) ON DELETE RESTRICT,
  app_id UUID NOT NULL REFERENCES merchant_app(id) ON DELETE RESTRICT,
  state VARCHAR(24) NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'inflight', 'delivered', 'failed', 'stopped')),
  automatic_attempt_count INTEGER NOT NULL DEFAULT 0
    CHECK (automatic_attempt_count >= 0 AND automatic_attempt_count <= 53),
  next_attempt_at TIMESTAMPTZ,
  lease_token UUID,
  lease_expires_at TIMESTAMPTZ,
  inflight_attempt_id UUID,
  inflight_resume_state VARCHAR(24)
    CHECK (inflight_resume_state IN ('pending', 'delivered', 'failed', 'stopped')),
  inflight_resume_next_attempt_at TIMESTAMPTZ,
  last_attempt_started_at TIMESTAMPTZ,
  last_error_code VARCHAR(64),
  last_error_safe VARCHAR(512),
  delivered_at TIMESTAMPTZ,
  stopped_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (state = 'inflight') = (
      lease_token IS NOT NULL
      AND lease_expires_at IS NOT NULL
      AND inflight_attempt_id IS NOT NULL
      AND inflight_resume_state IS NOT NULL
    )
  ),
  CHECK ((state = 'delivered') = (delivered_at IS NOT NULL)),
  CHECK ((state = 'stopped') = (stopped_at IS NOT NULL))
);

CREATE INDEX merchant_notification_schedule_dispatch_idx
  ON merchant_notification_schedule (next_attempt_at ASC, order_id ASC)
  WHERE state = 'pending';

CREATE INDEX merchant_notification_schedule_lease_idx
  ON merchant_notification_schedule (lease_expires_at ASC, order_id ASC)
  WHERE state = 'inflight';

CREATE TABLE merchant_notification_attempt (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES payment_order_registry(order_id) ON DELETE RESTRICT,
  merchant_id UUID NOT NULL REFERENCES merchant(id) ON DELETE RESTRICT,
  app_id UUID NOT NULL REFERENCES merchant_app(id) ON DELETE RESTRICT,
  trigger_type VARCHAR(16) NOT NULL CHECK (trigger_type IN ('automatic', 'manual')),
  automatic_attempt_no INTEGER CHECK (automatic_attempt_no BETWEEN 1 AND 53),
  target_url VARCHAR(2048) NOT NULL,
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  actor_user_id UUID REFERENCES console_user(id) ON DELETE RESTRICT,
  request_id UUID,
  started_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (trigger_type = 'automatic' AND automatic_attempt_no IS NOT NULL AND actor_user_id IS NULL)
    OR (trigger_type = 'manual' AND automatic_attempt_no IS NULL AND actor_user_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX merchant_notification_attempt_automatic_order_no_unique
  ON merchant_notification_attempt (order_id, automatic_attempt_no)
  WHERE automatic_attempt_no IS NOT NULL;

CREATE INDEX merchant_notification_attempt_order_started_idx
  ON merchant_notification_attempt (order_id, started_at ASC, id ASC);

CREATE TABLE merchant_notification_attempt_result (
  id UUID PRIMARY KEY,
  attempt_id UUID NOT NULL UNIQUE REFERENCES merchant_notification_attempt(id) ON DELETE RESTRICT,
  outcome VARCHAR(16) NOT NULL CHECK (outcome IN ('delivered', 'failed')),
  response_status SMALLINT CHECK (response_status BETWEEN 100 AND 599),
  failure_code VARCHAR(64),
  failure_safe VARCHAR(512),
  completed_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (outcome = 'delivered' AND response_status BETWEEN 200 AND 299 AND failure_code IS NULL AND failure_safe IS NULL)
    OR (outcome = 'failed' AND (response_status IS NULL OR response_status NOT BETWEEN 200 AND 299) AND failure_code IS NOT NULL)
  )
);

CREATE INDEX merchant_notification_attempt_result_completed_idx
  ON merchant_notification_attempt_result (completed_at ASC, id ASC);

CREATE OR REPLACE FUNCTION forbid_merchant_notification_attempt_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'merchant notification attempt records are immutable';
END;
$$;

CREATE TRIGGER merchant_notification_attempt_immutable
  BEFORE UPDATE OR DELETE ON merchant_notification_attempt
  FOR EACH ROW EXECUTE FUNCTION forbid_merchant_notification_attempt_mutation();

CREATE OR REPLACE FUNCTION forbid_merchant_notification_attempt_result_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'merchant notification attempt result records are immutable';
END;
$$;

CREATE TRIGGER merchant_notification_attempt_result_immutable
  BEFORE UPDATE OR DELETE ON merchant_notification_attempt_result
  FOR EACH ROW EXECUTE FUNCTION forbid_merchant_notification_attempt_result_mutation();

-- Existing callback-settlement rows predate the schedule.  Their state is
-- reconstructed without touching payment facts or delivery evidence.
INSERT INTO merchant_notification_schedule (
  order_id, merchant_id, app_id, state, automatic_attempt_count,
  next_attempt_at, delivered_at, stopped_at, created_at, updated_at
)
SELECT
  payment_order.id,
  payment_order.merchant_id,
  payment_order.app_id,
  CASE payment_order.notification_status
    WHEN 'pending' THEN 'pending'
    WHEN 'delivered' THEN 'delivered'
    WHEN 'stopped' THEN 'stopped'
    ELSE 'failed'
  END,
  0,
  CASE WHEN payment_order.notification_status = 'pending' THEN now() ELSE NULL END,
  CASE WHEN payment_order.notification_status = 'delivered' THEN payment_order.updated_at ELSE NULL END,
  CASE WHEN payment_order.notification_status = 'stopped' THEN payment_order.updated_at ELSE NULL END,
  payment_order.updated_at,
  payment_order.updated_at
FROM payment_order
WHERE payment_order.order_status = 'paid'
  AND payment_order.notification_status IN ('pending', 'delivered', 'failed', 'stopped')
ON CONFLICT (order_id) DO NOTHING;

-- The callback-settlement transaction now inserts the schedule atomically.
-- These old outbox rows have already been durably represented by the schedule,
-- so mark only that internal hand-off complete instead of leaving a phantom
-- worker backlog.
UPDATE outbox_event
SET state = 'delivered', delivered_at = COALESCE(delivered_at, now()), last_error_safe = NULL
WHERE event_type = 'payment.merchant_notification_requested'
  AND state = 'pending'
  AND EXISTS (
    SELECT 1
    FROM merchant_notification_schedule
    WHERE merchant_notification_schedule.order_id = outbox_event.aggregate_id
  );

INSERT INTO permission (code, display_name) VALUES
  ('order:notification:target:write', 'Change a merchant payment notification target'),
  ('order:notification:manual', 'Trigger a manual merchant payment notification')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code IN (
  'order:notification:target:write',
  'order:notification:manual'
)
WHERE role.code IN ('platform.super_admin', 'platform.operations')
ON CONFLICT DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, permission.code
FROM role
INNER JOIN permission ON permission.code = 'order:notification:manual'
WHERE role.code = 'platform.customer_support'
ON CONFLICT DO NOTHING;
