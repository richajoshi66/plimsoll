-- Telling other systems what happened. docs/adr/0015 explains the choices.

CREATE TABLE webhook_endpoints (
  tenant_id  uuid NOT NULL REFERENCES tenants (id),
  id         uuid NOT NULL DEFAULT uuidv7(),   -- its signing secret is derived from this
  url        text NOT NULL,
  events     text[] NOT NULL CHECK (cardinality(events) > 0),
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  PRIMARY KEY (tenant_id, id)
);

-- One event for one endpoint. It is written in the transaction of the change it reports, so
-- there is never an event without the change, or a change without its event.
CREATE TABLE webhook_deliveries (
  tenant_id       uuid NOT NULL,
  id              uuid NOT NULL DEFAULT uuidv7(), -- also the message id that the receiver sees
  endpoint_id     uuid NOT NULL,
  type            text NOT NULL,
  body            text NOT NULL,                -- as it is signed and sent, every time the same
  status          text NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','delivered','failed')),
  attempts        integer NOT NULL DEFAULT 0,
  tries           integer NOT NULL DEFAULT 0,   -- since the event or the last replay
  next_attempt_at timestamptz DEFAULT now(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, endpoint_id) REFERENCES webhook_endpoints (tenant_id, id)
);

CREATE TABLE webhook_attempts (
  tenant_id   uuid NOT NULL,
  delivery_id uuid NOT NULL,
  n           integer NOT NULL,
  at          timestamptz NOT NULL DEFAULT now(),
  ms          integer NOT NULL,
  status_code integer,                         -- null: there was no answer
  error       text,                            -- null: delivered
  PRIMARY KEY (tenant_id, delivery_id, n),
  FOREIGN KEY (tenant_id, delivery_id) REFERENCES webhook_deliveries (tenant_id, id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['webhook_endpoints','webhook_deliveries','webhook_attempts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (tenant_id = (SELECT app_tenant()))', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT ON webhook_endpoints, webhook_deliveries, webhook_attempts TO plimsoll_app;
GRANT UPDATE (removed_at) ON webhook_endpoints TO plimsoll_app;
GRANT UPDATE (status, attempts, tries, next_attempt_at) ON webhook_deliveries TO plimsoll_app;

-- A worker now names the kinds of job it can do. Slow receivers then only hold up the workers
-- for webhooks, and an older worker leaves a kind it does not know to a newer one.
DROP FUNCTION claim_job(interval);
CREATE FUNCTION claim_job(lease_for interval, kinds text[])
  RETURNS TABLE (id uuid, tenant_id uuid, kind text, subject_id uuid, lease uuid, attempts integer)
  LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE jobs j
     SET run_at = now() + lease_for, lease = gen_random_uuid(), attempts = j.attempts + 1
   WHERE j.id = (SELECT q.id FROM jobs q WHERE q.run_at <= now() AND q.kind = ANY (kinds)
                  ORDER BY q.run_at LIMIT 1 FOR UPDATE SKIP LOCKED)
  RETURNING j.id, j.tenant_id, j.kind, j.subject_id, j.lease, j.attempts
$$;
REVOKE EXECUTE ON FUNCTION claim_job(interval, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_job(interval, text[]) TO plimsoll_app;
