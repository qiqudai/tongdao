-- Core identities are intentionally integers: merchant IDs are allocated from
-- the externally visible merchant-number range, while user and agent IDs use
-- PostgreSQL identities.  UUIDs remain in place for immutable business facts
-- such as orders, applications, sessions and audit-event IDs.
--
-- This migration is deliberately fail-closed for a populated installation.
-- Existing UUID identities cannot be converted safely without an approved,
-- separately audited data-migration plan.  Local development reset/seed
-- recreates the schema and then applies this migration to an empty identity
-- domain.
DO $$
DECLARE
  candidate RECORD;
  foreign_key RECORD;
  has_identity_data BOOLEAN;
BEGIN
  FOR candidate IN
    SELECT table_schema, table_name, column_name
    FROM information_schema.columns
    WHERE data_type = 'uuid'
      AND NOT EXISTS (
        SELECT 1
        FROM pg_inherits
        INNER JOIN pg_class AS inherited_table ON inherited_table.oid = pg_inherits.inhrelid
        INNER JOIN pg_namespace AS inherited_schema ON inherited_schema.oid = inherited_table.relnamespace
        WHERE inherited_schema.nspname = table_schema
          AND inherited_table.relname = table_name
      )
      AND (
        (table_schema = 'public' AND table_name IN ('merchant', 'agent', 'console_user') AND column_name = 'id')
        OR column_name IN (
          'merchant_id',
          'agent_id',
          'parent_agent_id',
          'user_id',
          'actor_user_id',
          'created_by_user_id',
          'published_by_user_id',
          'rejected_by_user_id',
          'approved_by_user_id',
          'requested_by_user_id',
          'manual_transfer_confirmed_by_user_id',
          'cancelled_by_user_id',
          'recorded_by_user_id',
          'human_confirmed_by_user_id',
          'confirmed_by_user_id',
          'updated_by_user_id',
          'granted_by'
        )
      )
  LOOP
    EXECUTE format(
      'SELECT EXISTS (SELECT 1 FROM %I.%I WHERE %I IS NOT NULL LIMIT 1)',
      candidate.table_schema,
      candidate.table_name,
      candidate.column_name
    ) INTO has_identity_data;
    IF has_identity_data THEN
      RAISE EXCEPTION
        '053_integer_core_identity requires an empty identity domain; non-null value found at %.%.%',
        candidate.table_schema,
        candidate.table_name,
        candidate.column_name;
    END IF;
  END LOOP;

  CREATE TEMP TABLE integer_identity_foreign_keys ON COMMIT DROP AS
  SELECT
    conrelid::regclass::text AS relation_name,
    conname,
    pg_get_constraintdef(oid) AS definition
  FROM pg_constraint
  WHERE contype = 'f'
    AND conparentid = 0
    AND confrelid IN ('merchant'::regclass, 'agent'::regclass, 'console_user'::regclass);

  CREATE TEMP TABLE integer_identity_triggers ON COMMIT DROP AS
  SELECT
    trigger_class.oid::regclass::text AS relation_name,
    trigger_definition.tgname,
    pg_get_triggerdef(trigger_definition.oid) AS definition
  FROM pg_trigger AS trigger_definition
  INNER JOIN pg_class AS trigger_class ON trigger_class.oid = trigger_definition.tgrelid
  WHERE NOT trigger_definition.tgisinternal
    AND EXISTS (
      SELECT 1
      FROM information_schema.columns AS trigger_column
      WHERE trigger_column.table_schema = 'public'
        AND trigger_column.table_name = trigger_class.relname
        AND trigger_column.data_type = 'uuid'
        AND trigger_column.column_name IN (
          'merchant_id', 'agent_id', 'parent_agent_id', 'user_id', 'actor_user_id', 'created_by_user_id',
          'published_by_user_id', 'rejected_by_user_id', 'approved_by_user_id', 'requested_by_user_id',
          'manual_transfer_confirmed_by_user_id', 'cancelled_by_user_id', 'recorded_by_user_id',
          'human_confirmed_by_user_id', 'confirmed_by_user_id', 'updated_by_user_id', 'granted_by'
        )
    );

  CREATE TEMP TABLE integer_identity_checks ON COMMIT DROP AS
  SELECT
    check_table.oid::regclass::text AS relation_name,
    check_constraint.conname,
    pg_get_constraintdef(check_constraint.oid) AS definition
  FROM pg_constraint AS check_constraint
  INNER JOIN pg_class AS check_table ON check_table.oid = check_constraint.conrelid
  WHERE check_constraint.contype = 'c'
    AND check_constraint.conparentid = 0
    AND NOT EXISTS (
      SELECT 1
      FROM pg_inherits
      WHERE pg_inherits.inhrelid = check_table.oid
    )
    AND EXISTS (
      SELECT 1
      FROM information_schema.columns AS check_column
      WHERE check_column.table_schema = 'public'
        AND check_column.table_name = check_table.relname
        AND check_column.data_type = 'uuid'
        AND check_column.column_name IN (
          'merchant_id', 'agent_id', 'parent_agent_id', 'user_id', 'actor_user_id', 'created_by_user_id',
          'published_by_user_id', 'rejected_by_user_id', 'approved_by_user_id', 'requested_by_user_id',
          'manual_transfer_confirmed_by_user_id', 'cancelled_by_user_id', 'recorded_by_user_id',
          'human_confirmed_by_user_id', 'confirmed_by_user_id', 'updated_by_user_id', 'granted_by'
        )
    );

  FOR foreign_key IN SELECT * FROM integer_identity_foreign_keys LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', foreign_key.relation_name, foreign_key.conname);
  END LOOP;

  FOR candidate IN SELECT * FROM integer_identity_triggers LOOP
    EXECUTE format('DROP TRIGGER %I ON %s', candidate.tgname, candidate.relation_name);
  END LOOP;

  FOR candidate IN SELECT * FROM integer_identity_checks LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', candidate.relation_name, candidate.conname);
  END LOOP;

  -- This expression index contains a UUID sentinel and must be rebuilt after
  -- merchant_id becomes an integer.
  DROP INDEX IF EXISTS product_channel_route_version_scope_key;

  FOR candidate IN
    SELECT table_schema, table_name, column_name
    FROM information_schema.columns
    WHERE data_type = 'uuid'
      AND NOT EXISTS (
        SELECT 1
        FROM pg_inherits
        INNER JOIN pg_class AS inherited_table ON inherited_table.oid = pg_inherits.inhrelid
        INNER JOIN pg_namespace AS inherited_schema ON inherited_schema.oid = inherited_table.relnamespace
        WHERE inherited_schema.nspname = table_schema
          AND inherited_table.relname = table_name
      )
      AND (
        (table_schema = 'public' AND table_name IN ('merchant', 'agent', 'console_user') AND column_name = 'id')
        OR column_name IN (
          'merchant_id',
          'agent_id',
          'parent_agent_id',
          'user_id',
          'actor_user_id',
          'created_by_user_id',
          'published_by_user_id',
          'rejected_by_user_id',
          'approved_by_user_id',
          'requested_by_user_id',
          'manual_transfer_confirmed_by_user_id',
          'cancelled_by_user_id',
          'recorded_by_user_id',
          'human_confirmed_by_user_id',
          'confirmed_by_user_id',
          'updated_by_user_id',
          'granted_by'
        )
      )
      AND NOT (table_schema = 'public' AND table_name IN ('merchant', 'agent', 'console_user') AND column_name = 'id')
  LOOP
    EXECUTE format(
      'ALTER TABLE %I.%I ALTER COLUMN %I TYPE integer USING NULL::integer',
      candidate.table_schema,
      candidate.table_name,
      candidate.column_name
    );
  END LOOP;

  ALTER TABLE merchant DROP CONSTRAINT merchant_pkey;
  ALTER TABLE agent DROP CONSTRAINT agent_pkey;
  ALTER TABLE console_user DROP CONSTRAINT console_user_pkey;

  ALTER TABLE merchant ALTER COLUMN id TYPE integer USING NULL::integer;
  ALTER TABLE agent ALTER COLUMN id TYPE integer USING NULL::integer;
  ALTER TABLE console_user ALTER COLUMN id TYPE integer USING NULL::integer;

  ALTER TABLE merchant ADD CONSTRAINT merchant_pkey PRIMARY KEY (id);
  ALTER TABLE agent ADD CONSTRAINT agent_pkey PRIMARY KEY (id);
  ALTER TABLE console_user ADD CONSTRAINT console_user_pkey PRIMARY KEY (id);
  ALTER TABLE agent ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY;
  ALTER TABLE console_user ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY;

  -- Audit resources can now point at either UUID business facts or integer
  -- identities.  Store their canonical textual representation; audit linkage
  -- remains immutable and is never used as an authorization source.
  ALTER TABLE audit_event
    ALTER COLUMN resource_id TYPE text USING resource_id::text;

  FOR foreign_key IN SELECT * FROM integer_identity_foreign_keys LOOP
    EXECUTE format(
      'ALTER TABLE %s ADD CONSTRAINT %I %s',
      foreign_key.relation_name,
      foreign_key.conname,
      foreign_key.definition
    );
  END LOOP;

  FOR candidate IN SELECT * FROM integer_identity_checks LOOP
    EXECUTE format(
      'ALTER TABLE %s ADD CONSTRAINT %I %s',
      candidate.relation_name,
      candidate.conname,
      candidate.definition
    );
  END LOOP;

  FOR candidate IN SELECT * FROM integer_identity_triggers LOOP
    EXECUTE candidate.definition;
  END LOOP;
END;
$$;

CREATE UNIQUE INDEX product_channel_route_version_scope_key
  ON product_channel_route_version (
    product_id,
    COALESCE(merchant_id, 0),
    COALESCE(supplier_connection_version_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(channel_account_version_id, '00000000-0000-0000-0000-000000000000'::uuid),
    version
  );

ALTER TABLE merchant
  ADD CONSTRAINT merchant_id_numeric_range CHECK (id BETWEEN 10000 AND 199999),
  ADD CONSTRAINT merchant_no_matches_id CHECK (merchant_no = id::text AND merchant_no ~ '^1[0-9]{4,5}$');
