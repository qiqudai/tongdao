ALTER TABLE cold_archive.payment_order
  ADD COLUMN archive_attempt_id UUID;
ALTER TABLE cold_archive.order_event
  ADD COLUMN archive_attempt_id UUID;

ALTER TABLE cold_archive.payment_order DISABLE TRIGGER cold_payment_order_immutable;
ALTER TABLE cold_archive.order_event DISABLE TRIGGER cold_order_event_immutable;

UPDATE cold_archive.payment_order
SET archive_attempt_id = '00000000-0000-0000-0000-000000000001'::uuid
WHERE archive_attempt_id IS NULL;
UPDATE cold_archive.order_event
SET archive_attempt_id = '00000000-0000-0000-0000-000000000001'::uuid
WHERE archive_attempt_id IS NULL;

ALTER TABLE cold_archive.order_event
  DROP CONSTRAINT order_event_order_id_fkey,
  DROP CONSTRAINT order_event_pkey;
ALTER TABLE cold_archive.payment_order
  DROP CONSTRAINT payment_order_merchant_id_app_id_merchant_order_no_key,
  DROP CONSTRAINT payment_order_pkey;

ALTER TABLE cold_archive.payment_order
  ALTER COLUMN archive_attempt_id SET NOT NULL,
  ADD PRIMARY KEY (archive_attempt_id, id),
  ADD UNIQUE (archive_attempt_id, merchant_id, app_id, merchant_order_no);
ALTER TABLE cold_archive.order_event
  ALTER COLUMN archive_attempt_id SET NOT NULL,
  ADD PRIMARY KEY (archive_attempt_id, id),
  ADD CONSTRAINT order_event_order_attempt_fkey
    FOREIGN KEY (archive_attempt_id, order_id)
    REFERENCES cold_archive.payment_order (archive_attempt_id, id)
    ON DELETE RESTRICT;

CREATE INDEX cold_payment_order_attempt_day_created_idx
  ON cold_archive.payment_order (archive_attempt_id, source_day_utc, created_at DESC, id DESC);
CREATE INDEX cold_order_event_attempt_order_occurred_idx
  ON cold_archive.order_event (archive_attempt_id, order_id, occurred_at ASC, id ASC);

ALTER TABLE cold_archive.payment_order ENABLE TRIGGER cold_payment_order_immutable;
ALTER TABLE cold_archive.order_event ENABLE TRIGGER cold_order_event_immutable;
