-- `channel_partner.id` is an identity column, but historic/bootstrap imports
-- may legitimately have supplied explicit integer IDs.  Reconcile the owned
-- sequence once before normal management creation begins so the first new
-- channel partner cannot collide with an imported identity.
SELECT setval(
  pg_get_serial_sequence('channel_partner', 'id'),
  COALESCE((SELECT MAX(id) FROM channel_partner), 1),
  EXISTS (SELECT 1 FROM channel_partner)
);
