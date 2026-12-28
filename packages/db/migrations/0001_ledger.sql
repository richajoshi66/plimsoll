-- The ledger: what was shipped, which factors were known, and what was calculated from them.
-- Needs PostgreSQL 18. Runs as the owning role, which is neither a superuser nor the application.
-- docs/adr/0005 explains the publication numbers and docs/adr/0006 the tenant isolation.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- The tenant of the current transaction, or null, which matches no row.
CREATE FUNCTION app_tenant() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  RETURN nullif(current_setting('app.tenant_id', true), '')::uuid;

CREATE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % refused', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END $$;

-- ---------------------------------------------------------------- factors (shared by all tenants)

CREATE TABLE factor_sets (
  id            text PRIMARY KEY,
  family        text NOT NULL,                 -- one publisher's series, for example uk-ghg
  details       jsonb NOT NULL,                -- publisher, title, version, licence, attribution
  content_hash  text NOT NULL,                 -- a changed set under an old id is refused
  -- A corrected edition replaces another. Editions for different years do not: both stay in use.
  supersedes_id text UNIQUE REFERENCES factor_sets (id) CHECK (supersedes_id <> id),
  recorded_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE emission_factors (
  id              text PRIMARY KEY,
  factor_set_id   text NOT NULL REFERENCES factor_sets (id),
  mode            text NOT NULL CHECK (mode IN ('road','rail','sea','air','inland_waterway','hub')),
  category        text NOT NULL,
  stage           text NOT NULL CHECK (stage IN ('ttw','wtt')),
  value           numeric NOT NULL CHECK (value > 0),       -- no scale: digits stay as published
  unit            text NOT NULL,
  distance_basis  text CHECK (distance_basis IN ('sfd','gcd','actual')),
  distance_stated boolean,
  quality         text NOT NULL CHECK (quality IN ('primary','modelled','default')),
  valid_during    daterange NOT NULL CHECK (NOT isempty(valid_during)),
  source_ref      text NOT NULL,
  CHECK ((mode = 'hub') = (distance_basis IS NULL)),
  CHECK ((distance_basis IS NULL) = (distance_stated IS NULL)),
  -- Within one set, at most one factor answers for a given day.
  EXCLUDE USING gist (factor_set_id WITH =, mode WITH =, category WITH =, stage WITH =,
                      valid_during WITH &&)
);

-- ---------------------------------------------------------------- tenants and activity data

CREATE TABLE tenants (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  name          text NOT NULL,
  factor_family text NOT NULL
);

-- Every key below starts with tenant_id, and so does every foreign key. A row therefore cannot
-- point at another tenant's row, even though foreign key checks do not apply row security.

CREATE TABLE customers (
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  id          uuid NOT NULL DEFAULT uuidv7(),
  external_id text NOT NULL,
  name        text NOT NULL,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, external_id)
);

CREATE TABLE shipments (
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  id          uuid NOT NULL DEFAULT uuidv7(),
  external_id text NOT NULL,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, external_id)
);

-- A correction is a new revision, so a past report keeps its customer and lane as well.
CREATE TABLE shipment_revisions (
  tenant_id    uuid NOT NULL,
  id           uuid NOT NULL DEFAULT uuidv7(),
  shipment_id  uuid NOT NULL,
  revision     integer NOT NULL CHECK (revision > 0),
  customer_id  uuid NOT NULL,
  origin       text NOT NULL,
  destination  text NOT NULL,
  content_hash text NOT NULL,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, shipment_id, revision),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipments (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id)
);

-- A leg or a hub operation: its lasting identity within a shipment.
CREATE TABLE legs (
  tenant_id   uuid NOT NULL,
  id          uuid NOT NULL DEFAULT uuidv7(),
  shipment_id uuid NOT NULL,
  reference   text NOT NULL,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, shipment_id, reference),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipments (tenant_id, id)
);

CREATE TABLE leg_revisions (
  tenant_id            uuid NOT NULL,
  id                   uuid NOT NULL DEFAULT uuidv7(),
  leg_id               uuid NOT NULL,
  shipment_revision_id uuid NOT NULL,
  position             integer NOT NULL,
  mode                 text NOT NULL,
  category             text NOT NULL,
  activity_date        date NOT NULL,
  element              jsonb NOT NULL,         -- the engine's input, as supplied
  element_hash         text NOT NULL,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, leg_id, id),
  UNIQUE (tenant_id, shipment_revision_id, leg_id),
  FOREIGN KEY (tenant_id, leg_id) REFERENCES legs (tenant_id, id),
  FOREIGN KEY (tenant_id, shipment_revision_id) REFERENCES shipment_revisions (tenant_id, id)
);

-- ---------------------------------------------------------------- publications

-- One row per tenant: the number of the last publication. Its row lock is what makes the order
-- of numbers the order of commits.
CREATE TABLE ledger_heads (
  tenant_id    uuid PRIMARY KEY REFERENCES tenants (id),
  seq          integer NOT NULL DEFAULT 0,
  published_at timestamptz NOT NULL DEFAULT '-infinity'
);

CREATE TABLE publications (
  tenant_id      uuid NOT NULL REFERENCES tenants (id),
  seq            integer NOT NULL,
  published_at   timestamptz NOT NULL,
  -- The transaction that made it. Entries may only be added by that same transaction.
  txid           xid8 NOT NULL,
  reason         text NOT NULL CHECK (reason IN ('shipment','recalculation')),
  published_by   uuid,
  method_version text NOT NULL,
  factor_set_ids text[] NOT NULL,
  run_hash       text NOT NULL,
  PRIMARY KEY (tenant_id, seq)
);

CREATE FUNCTION assign_publication() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  -- Lock first, read the clock second, in separate statements. Within one UPDATE the clock could
  -- be read before the wait for the lock, and the time would then be earlier than a report that
  -- was read during the wait.
  PERFORM 1 FROM ledger_heads WHERE tenant_id = NEW.tenant_id FOR UPDATE;
  UPDATE ledger_heads
     SET seq = seq + 1,
         published_at = greatest(clock_timestamp(), published_at + interval '1 microsecond')
   WHERE tenant_id = NEW.tenant_id
  RETURNING seq, published_at INTO NEW.seq, NEW.published_at;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no ledger for this tenant' USING ERRCODE = 'insufficient_privilege';
  END IF;
  NEW.txid := pg_current_xact_id();
  RETURN NEW;
END $$;

CREATE TRIGGER assign BEFORE INSERT ON publications
  FOR EACH ROW EXECUTE FUNCTION assign_publication();

-- The last publication at a moment that has passed. The shared lock waits for a publication that
-- has its time but has not committed; without it, the answer could change a second later.
-- Call it in a short transaction of its own: publishers wait while the lock is held.
CREATE FUNCTION ledger_seq_at(moment timestamptz) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF moment > clock_timestamp() THEN
    RAISE EXCEPTION 'the ledger has no future' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  PERFORM 1 FROM ledger_heads WHERE tenant_id = app_tenant() FOR SHARE;
  RETURN (SELECT coalesce(max(seq), 0) FROM publications
           WHERE tenant_id = app_tenant() AND published_at <= moment);
END $$;

-- ---------------------------------------------------------------- the ledger

CREATE TABLE ledger_entries (
  tenant_id           uuid NOT NULL,
  id                  uuid NOT NULL DEFAULT uuidv7(),
  leg_id              uuid NOT NULL,
  leg_revision_id     uuid NOT NULL,
  seq                 integer NOT NULL,
  supersedes_id       uuid CHECK (supersedes_id <> id),
  -- A refusal is an entry too, and so is a removal. Otherwise the old number would still stand.
  status              text NOT NULL CHECK (status IN ('calculated','refused','removed')),
  ttw_kg              numeric(16,6),
  wtt_kg              numeric(16,6),           -- null: the factor set has no fuel production
  tonne_km            numeric(16,4),           -- null for a hub
  distance_adjustment numeric,
  ttw_factor_id       text REFERENCES emission_factors (id),
  wtt_factor_id       text REFERENCES emission_factors (id),
  quality             text CHECK (quality IN ('primary','modelled','default')),
  assumptions         text[],
  method_version      text NOT NULL,
  input_hash          text,
  result_hash         text,
  refusal_code        text,
  refusal_message     text,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, leg_id, id),
  FOREIGN KEY (tenant_id, seq) REFERENCES publications (tenant_id, seq),
  FOREIGN KEY (tenant_id, leg_id, leg_revision_id) REFERENCES leg_revisions (tenant_id, leg_id, id),

  -- Together these make the entries of a leg one unbranched chain in publication order.
  CONSTRAINT supersedes_same_leg
    FOREIGN KEY (tenant_id, leg_id, supersedes_id) REFERENCES ledger_entries (tenant_id, leg_id, id),
  CONSTRAINT superseded_once UNIQUE (tenant_id, supersedes_id),
  CONSTRAINT one_entry_per_publication UNIQUE (tenant_id, leg_id, seq),

  CONSTRAINT complete_for_status CHECK (CASE status
    WHEN 'calculated' THEN
      num_nulls(ttw_kg, ttw_factor_id, distance_adjustment, quality, assumptions,
                input_hash, result_hash) = 0
      AND (wtt_kg IS NULL) = (wtt_factor_id IS NULL)
      AND num_nonnulls(refusal_code, refusal_message) = 0
    WHEN 'refused' THEN
      num_nulls(refusal_code, refusal_message) = 0
      AND num_nonnulls(ttw_kg, wtt_kg, tonne_km, ttw_factor_id, wtt_factor_id, result_hash) = 0
    ELSE
      num_nonnulls(ttw_kg, wtt_kg, tonne_km, ttw_factor_id, wtt_factor_id, result_hash,
                   refusal_code) = 0
  END)
);
CREATE UNIQUE INDEX one_first_entry ON ledger_entries (tenant_id, leg_id)
  WHERE supersedes_id IS NULL;

-- Adding an entry to an old publication would rewrite every report read since.
CREATE FUNCTION only_own_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM (SELECT DISTINCT tenant_id, seq FROM added) a
      LEFT JOIN publications p USING (tenant_id, seq)
     WHERE p.txid IS DISTINCT FROM pg_current_xact_id()
  ) THEN
    RAISE EXCEPTION 'this publication is closed' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER own_publication AFTER INSERT ON ledger_entries
  REFERENCING NEW TABLE AS added
  FOR EACH STATEMENT EXECUTE FUNCTION only_own_publication();

-- The ledger as it stood after publication at_seq. An entry stops counting when its successor is
-- published, not when a successor exists: something superseded today still counts last month.
CREATE FUNCTION ledger_at(at_seq integer) RETURNS SETOF ledger_entries
  LANGUAGE sql STABLE AS $$
  SELECT e.*
    FROM ledger_entries e
   WHERE e.tenant_id = (SELECT app_tenant())
     AND e.seq <= at_seq
     AND NOT EXISTS (
       SELECT 1 FROM ledger_entries later
        WHERE later.tenant_id = e.tenant_id
          AND later.supersedes_id = e.id
          AND later.seq <= at_seq)
$$;

-- ---------------------------------------------------------------- append-only, isolation, grants

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['factor_sets','emission_factors','shipments','shipment_revisions',
                           'legs','leg_revisions','publications','ledger_entries'] LOOP
    EXECUTE format('CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON %I
                    FOR EACH ROW EXECUTE FUNCTION refuse_change()', t);
    EXECUTE format('CREATE TRIGGER no_truncate BEFORE TRUNCATE ON %I
                    FOR EACH STATEMENT EXECUTE FUNCTION refuse_change()', t);
  END LOOP;

  -- FORCE matters: without it the policies do not apply to the role that owns the tables.
  FOREACH t IN ARRAY ARRAY['customers','shipments','shipment_revisions','legs','leg_revisions',
                           'ledger_heads','publications','ledger_entries'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (tenant_id = (SELECT app_tenant()))', t);
  END LOOP;
END $$;

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON tenants USING (id = (SELECT app_tenant()));

REVOKE EXECUTE ON FUNCTION ledger_seq_at(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ledger_seq_at(timestamptz) TO plimsoll_app;
GRANT SELECT ON factor_sets, emission_factors, tenants, ledger_heads TO plimsoll_app;
GRANT SELECT, INSERT ON customers, shipments, shipment_revisions, legs, leg_revisions,
  publications, ledger_entries TO plimsoll_app;
GRANT UPDATE (name) ON customers TO plimsoll_app;
