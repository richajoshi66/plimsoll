-- Background work. A job is created in the same transaction as the thing it works on, so there is
-- never one without the other. docs/adr/0009 explains why the queue is in PostgreSQL.

-- The application has no rights on this table and uses the functions below: a worker must see the
-- jobs of all tenants, and nothing else may.
CREATE TABLE jobs (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id  uuid NOT NULL REFERENCES tenants (id),
  kind       text NOT NULL,
  subject_id uuid NOT NULL,
  -- When it may next be claimed. Claiming moves this ahead by the lease, so the job of a worker
  -- that died comes back by itself.
  run_at     timestamptz NOT NULL DEFAULT now(),
  lease      uuid,                               -- changes with each claim
  attempts   integer NOT NULL DEFAULT 0,         -- since the last progress
  last_error text,
  UNIQUE (kind, subject_id)
);
CREATE INDEX ON jobs (run_at);

CREATE FUNCTION enqueue_job(kind text, subject uuid) RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO jobs (tenant_id, kind, subject_id) VALUES (app_tenant(), kind, subject)
$$;

CREATE FUNCTION claim_job(lease_for interval)
  RETURNS TABLE (id uuid, tenant_id uuid, kind text, subject_id uuid, lease uuid, attempts integer)
  LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE jobs j
     SET run_at = now() + lease_for, lease = gen_random_uuid(), attempts = j.attempts + 1
   WHERE j.id = (SELECT q.id FROM jobs q WHERE q.run_at <= now()
                  ORDER BY q.run_at LIMIT 1 FOR UPDATE SKIP LOCKED)
  RETURNING j.id, j.tenant_id, j.kind, j.subject_id, j.lease, j.attempts
$$;

-- Each returns false when another worker has the job now.
CREATE FUNCTION renew_job(job uuid, held uuid, lease_for interval) RETURNS boolean
  LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH u AS (UPDATE jobs SET run_at = now() + lease_for, attempts = 1
              WHERE id = job AND lease = held RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM u)
$$;
CREATE FUNCTION finish_job(job uuid, held uuid) RETURNS boolean
  LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH d AS (DELETE FROM jobs WHERE id = job AND lease = held RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM d)
$$;
CREATE FUNCTION postpone_job(job uuid, held uuid, delay interval, error text) RETURNS boolean
  LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH u AS (UPDATE jobs SET run_at = now() + delay, lease = NULL, last_error = error
              WHERE id = job AND lease = held RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM u)
$$;

-- ---------------------------------------------------------------- recalculation runs

CREATE TABLE calc_runs (
  tenant_id      uuid NOT NULL REFERENCES tenants (id),
  id             uuid NOT NULL DEFAULT uuidv7(),
  period_from    date NOT NULL,
  period_to      date NOT NULL CHECK (period_to > period_from),
  factor_set_ids text[] NOT NULL,              -- fixed at the start, so all chunks agree
  requested_by   uuid REFERENCES users (id),
  status         text NOT NULL DEFAULT 'queued'
                 CHECK (status IN ('queued','running','succeeded','failed')),
  pass           integer NOT NULL DEFAULT 1,
  last_leg_id    uuid,                         -- progress within the pass
  calculated     integer NOT NULL DEFAULT 0,   -- legs in the current pass
  written        integer NOT NULL DEFAULT 0,   -- entries published, over all passes
  seq            integer,                      -- the last publication, if anything changed
  run_hash       text,
  error          text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  finished_at    timestamptz,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, seq) REFERENCES publications (tenant_id, seq)
);

-- Results wait here until the whole period is calculated, and are then published at once.
CREATE TABLE calc_results (
  tenant_id     uuid NOT NULL,
  run_id        uuid NOT NULL,
  leg_id        uuid NOT NULL,
  supersedes_id uuid NOT NULL,                 -- the entry that stood when this was calculated
  result_hash   text,                          -- null for a refusal
  entry         jsonb,                         -- null when the standing entry is still right
  PRIMARY KEY (tenant_id, run_id, leg_id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES calc_runs (tenant_id, id)
);

-- Holds the ledger's lock until the transaction ends. With it, "is this entry still current?"
-- keeps its answer until the new entries are in.
CREATE FUNCTION lock_ledger() RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT 1 FROM ledger_heads WHERE tenant_id = app_tenant() FOR UPDATE
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['calc_runs','calc_results'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (tenant_id = (SELECT app_tenant()))', t);
  END LOOP;
END $$;

REVOKE EXECUTE ON FUNCTION enqueue_job(text, uuid), claim_job(interval),
  renew_job(uuid, uuid, interval), finish_job(uuid, uuid),
  postpone_job(uuid, uuid, interval, text), lock_ledger() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION enqueue_job(text, uuid), claim_job(interval),
  renew_job(uuid, uuid, interval), finish_job(uuid, uuid),
  postpone_job(uuid, uuid, interval, text), lock_ledger() TO plimsoll_app;
GRANT SELECT, INSERT, UPDATE ON calc_runs TO plimsoll_app;
GRANT SELECT, INSERT, DELETE ON calc_results TO plimsoll_app;
