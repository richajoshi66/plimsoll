-- Summary rows, so that a total need not add up every entry. Each publication adds the difference
-- it made, never a new balance. The sum of the differences up to a publication is therefore the
-- total at that publication, and past reports are as fast and as fixed as the current one.
-- docs/adr/0011 has the measurements behind this.

DO $$ BEGIN
  -- Row security hides entries from this role, so it is lifted for the check. Everything here is
  -- one transaction.
  ALTER TABLE ledger_entries NO FORCE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM ledger_entries) THEN
    RAISE EXCEPTION 'this ledger has entries from before summaries existed'
      USING HINT = 'Nothing was deployed before this version. Create the database again.';
  END IF;
  ALTER TABLE ledger_entries FORCE ROW LEVEL SECURITY;
END $$;

CREATE TABLE rollup_deltas (
  tenant_id     uuid NOT NULL,
  seq           integer NOT NULL,
  dimension     text NOT NULL CHECK (dimension IN ('customer','lane','mode')),
  key           text NOT NULL,                 -- customer's external id, "origin > destination", mode
  month         date NOT NULL,                 -- first day of the activity's month
  ttw_kg        numeric NOT NULL,
  wtt_kg        numeric NOT NULL,
  tonne_km      numeric NOT NULL,
  legs          integer NOT NULL,
  refused       integer NOT NULL,
  without_wtt   integer NOT NULL,
  FOREIGN KEY (tenant_id, seq) REFERENCES publications (tenant_id, seq)
);
CREATE INDEX ON rollup_deltas (tenant_id, dimension, seq);

-- Runs with the owner's rights: the application can read summaries and cannot write them.
CREATE FUNCTION add_rollup_deltas() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO rollup_deltas
  SELECT x.tenant_id, x.seq, d.dimension, d.key, date_trunc('month', r.activity_date)::date,
         sum(x.sign * coalesce(x.ttw_kg, 0)), sum(x.sign * coalesce(x.wtt_kg, 0)),
         sum(x.sign * coalesce(x.tonne_km, 0)), sum(x.sign),
         sum(x.sign * (x.status = 'refused')::integer),
         sum(x.sign * (x.status = 'calculated' AND x.wtt_kg IS NULL)::integer)
    FROM (
      SELECT 1 AS sign, tenant_id, seq, leg_revision_id, status, ttw_kg, wtt_kg, tonne_km
        FROM added
      UNION ALL                                  -- and what those entries replace
      SELECT -1, a.tenant_id, a.seq, o.leg_revision_id, o.status, o.ttw_kg, o.wtt_kg, o.tonne_km
        FROM added a
        JOIN ledger_entries o ON o.tenant_id = a.tenant_id AND o.id = a.supersedes_id
    ) x
    JOIN leg_revisions r ON r.tenant_id = x.tenant_id AND r.id = x.leg_revision_id
    JOIN shipment_revisions s ON s.tenant_id = r.tenant_id AND s.id = r.shipment_revision_id
    JOIN customers c ON c.tenant_id = s.tenant_id AND c.id = s.customer_id
    CROSS JOIN LATERAL (VALUES ('customer', c.external_id),
                               ('lane', s.origin || ' > ' || s.destination),
                               ('mode', r.mode)) d (dimension, key)
   WHERE x.status <> 'removed'
   GROUP BY 1, 2, 3, 4, 5
  HAVING (sum(x.sign * coalesce(x.ttw_kg, 0)), sum(x.sign * coalesce(x.wtt_kg, 0)),
          sum(x.sign * coalesce(x.tonne_km, 0)), sum(x.sign),
          sum(x.sign * (x.status = 'refused')::integer),
          sum(x.sign * (x.status = 'calculated' AND x.wtt_kg IS NULL)::integer))
         IS DISTINCT FROM (0::numeric, 0::numeric, 0::numeric, 0::bigint, 0::bigint, 0::bigint);
  RETURN NULL;
END $$;
CREATE TRIGGER rollup AFTER INSERT ON ledger_entries
  REFERENCING NEW TABLE AS added
  FOR EACH STATEMENT EXECUTE FUNCTION add_rollup_deltas();

CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON rollup_deltas
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON rollup_deltas
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
ALTER TABLE rollup_deltas ENABLE ROW LEVEL SECURITY;
ALTER TABLE rollup_deltas FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON rollup_deltas USING (tenant_id = (SELECT app_tenant()));
GRANT SELECT ON rollup_deltas TO plimsoll_app;
