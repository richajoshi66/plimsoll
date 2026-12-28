-- Files of shipments. Rows wait in import_rows and are deleted once the import is over.
-- docs/adr/0010 explains why a file is staged here and not in object storage.

ALTER TABLE publications DROP CONSTRAINT publications_reason_check;
ALTER TABLE publications ADD CONSTRAINT publications_reason_check
  CHECK (reason IN ('shipment','recalculation','import'));

CREATE TABLE imports (
  tenant_id       uuid NOT NULL REFERENCES tenants (id),
  id              uuid NOT NULL DEFAULT uuidv7(),
  file_name       text NOT NULL,
  requested_by    uuid REFERENCES users (id),
  status          text NOT NULL DEFAULT 'receiving'
                  CHECK (status IN ('receiving','queued','running','succeeded','failed')),
  bytes           bigint,
  sha256          text,                        -- of the file, so that it can be recognised later
  ignored_columns text[] NOT NULL DEFAULT '{}',
  rows            integer NOT NULL DEFAULT 0,
  last_ref        text COLLATE "C",            -- progress: shipments up to here are done
  saved           integer NOT NULL DEFAULT 0,  -- shipments created or corrected
  unchanged       integer NOT NULL DEFAULT 0,
  rejected        integer NOT NULL DEFAULT 0,
  refused_legs    integer NOT NULL DEFAULT 0,  -- saved, but without a factor that fits
  errors          integer NOT NULL DEFAULT 0,
  error           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz,
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE import_rows (
  tenant_id    uuid NOT NULL,
  import_id    uuid NOT NULL,
  shipment_ref text COLLATE "C" NOT NULL,      -- a shipment's rows need not be together in the file
  line         integer NOT NULL,
  cells        jsonb NOT NULL,
  PRIMARY KEY (tenant_id, import_id, shipment_ref, line),
  FOREIGN KEY (tenant_id, import_id) REFERENCES imports (tenant_id, id)
);

CREATE TABLE import_errors (
  tenant_id   uuid NOT NULL,
  import_id   uuid NOT NULL,
  n           integer NOT NULL,                -- 1, 2, 3 ... within the import, for paging
  line        integer NOT NULL,
  column_name text,
  message     text NOT NULL,
  PRIMARY KEY (tenant_id, import_id, n),
  FOREIGN KEY (tenant_id, import_id) REFERENCES imports (tenant_id, id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['imports','import_rows','import_errors'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (tenant_id = (SELECT app_tenant()))', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON imports TO plimsoll_app;
GRANT SELECT, INSERT, DELETE ON import_rows TO plimsoll_app;
GRANT SELECT, INSERT ON import_errors TO plimsoll_app;
