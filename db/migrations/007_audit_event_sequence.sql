ALTER TABLE audit_event
  ADD COLUMN audit_sequence BIGINT GENERATED ALWAYS AS IDENTITY;

ALTER TABLE audit_event
  ADD CONSTRAINT audit_event_sequence_unique UNIQUE (audit_sequence);

CREATE INDEX audit_event_merchant_timeline_idx
  ON audit_event (merchant_id, occurred_at ASC, audit_sequence ASC);
