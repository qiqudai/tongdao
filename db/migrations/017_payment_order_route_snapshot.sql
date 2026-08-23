ALTER TABLE payment_order
  ADD COLUMN selected_route_version_id UUID REFERENCES product_channel_route_version(id),
  ADD COLUMN selected_supplier_connection_version_id UUID REFERENCES supplier_connection_version(id),
  ADD COLUMN routing_snapshot JSONB;

ALTER TABLE payment_order
  ADD CONSTRAINT payment_order_route_snapshot_consistency
  CHECK (
    (selected_route_version_id IS NULL
      AND selected_supplier_connection_version_id IS NULL
      AND routing_snapshot IS NULL)
    OR
    (selected_route_version_id IS NOT NULL
      AND selected_supplier_connection_version_id IS NOT NULL
      AND routing_snapshot IS NOT NULL
      AND jsonb_typeof(routing_snapshot) = 'object')
  ) NOT VALID;

CREATE INDEX payment_order_selected_route_created_idx
  ON payment_order (selected_route_version_id, created_at DESC)
  WHERE selected_route_version_id IS NOT NULL;

CREATE INDEX payment_order_selected_supplier_connection_created_idx
  ON payment_order (selected_supplier_connection_version_id, created_at DESC)
  WHERE selected_supplier_connection_version_id IS NOT NULL;
