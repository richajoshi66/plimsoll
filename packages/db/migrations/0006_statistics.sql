-- After a large import the planner still believes the tables are small, and picks plans that take
-- many times as long. Autovacuum corrects that some time later; an import need not wait for it.
-- The application may not ANALYZE tables it does not own, hence a function for exactly these.
CREATE FUNCTION refresh_statistics() RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  ANALYZE customers, shipments, shipment_revisions, legs, leg_revisions, publications,
          ledger_entries, rollup_deltas;
END $$;
REVOKE EXECUTE ON FUNCTION refresh_statistics() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION refresh_statistics() TO plimsoll_app;
