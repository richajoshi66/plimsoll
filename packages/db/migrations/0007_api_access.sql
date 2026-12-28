-- Keys for programs, and rate limits. docs/adr/0014 explains both.

-- As with sessions, the application has no rights on these tables and calls the functions below.
-- A faulty query can therefore neither list keys nor lift a limit.
CREATE TABLE api_keys (
  tenant_id    uuid NOT NULL REFERENCES tenants (id),
  id           uuid NOT NULL DEFAULT uuidv7(),
  name         text NOT NULL,
  prefix       text NOT NULL,                  -- the start of the key, to recognise it by
  token_hash   bytea NOT NULL UNIQUE,          -- SHA-256 of the key; the key is not stored
  scopes       text[] NOT NULL CHECK (cardinality(scopes) > 0),
  created_by   uuid NOT NULL REFERENCES users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz,
  last_used_at timestamptz,
  -- A revoked key keeps its row: the ledger names the key that published an entry.
  revoked_at   timestamptz,
  revoked_by   uuid REFERENCES users (id),
  PRIMARY KEY (tenant_id, id)
);

CREATE FUNCTION create_api_key(name text, prefix text, token bytea, scopes text[],
                               lifetime interval, person uuid) RETURNS uuid
  LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO api_keys (tenant_id, name, prefix, token_hash, scopes, expires_at, created_by)
  VALUES (app_tenant(), name, prefix, token, scopes, now() + lifetime, person) RETURNING id
$$;

CREATE FUNCTION list_api_keys()
  RETURNS TABLE (id uuid, name text, prefix text, scopes text[], created_at timestamptz,
                 expires_at timestamptz, last_used_at timestamptz, revoked_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT k.id, k.name, k.prefix, k.scopes, k.created_at, k.expires_at, k.last_used_at, k.revoked_at
    FROM api_keys k WHERE k.tenant_id = app_tenant() ORDER BY k.id DESC
$$;

-- False when this tenant has no such key. Revoking twice keeps the first time.
CREATE FUNCTION revoke_api_key(key uuid, person uuid) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE api_keys SET revoked_by = coalesce(revoked_by, person),
                      revoked_at = coalesce(revoked_at, now())
   WHERE tenant_id = app_tenant() AND id = key;
  RETURN FOUND;
END $$;

CREATE FUNCTION auth_api_key(token bytea) RETURNS TABLE (tenant_id uuid, id uuid, scopes text[])
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  -- To the minute is enough to see whether a key is in use, and saves a write per request.
  UPDATE api_keys k SET last_used_at = now()
   WHERE k.token_hash = token AND k.revoked_at IS NULL
     AND (k.last_used_at IS NULL OR k.last_used_at < now() - interval '1 minute');
  RETURN QUERY SELECT k.tenant_id, k.id, k.scopes FROM api_keys k
    WHERE k.token_hash = token AND k.revoked_at IS NULL
      AND (k.expires_at IS NULL OR k.expires_at > now());
END $$;

-- ---------------------------------------------------------------- which program did it

ALTER TABLE publications ADD COLUMN published_by_key uuid,
  ADD FOREIGN KEY (tenant_id, published_by_key) REFERENCES api_keys (tenant_id, id);
ALTER TABLE calc_runs ADD COLUMN requested_by_key uuid,
  ADD FOREIGN KEY (tenant_id, requested_by_key) REFERENCES api_keys (tenant_id, id);
ALTER TABLE imports ADD COLUMN requested_by_key uuid,
  ADD FOREIGN KEY (tenant_id, requested_by_key) REFERENCES api_keys (tenant_id, id);

-- ---------------------------------------------------------------- rate limits

-- Unlogged: losing it in a crash only gives everyone a full allowance again.
CREATE UNLOGGED TABLE rate_limits (
  bucket  text PRIMARY KEY,
  full_at timestamptz NOT NULL                 -- when the whole allowance is back
);
CREATE INDEX ON rate_limits (full_at);

-- Takes one of `burst` tokens, of which one comes back per `every`. Returns 0, or the seconds
-- until the next token. One number per bucket is enough: a bucket that is full again at t has
-- (t - now) / every tokens missing.
CREATE FUNCTION take_token(name text, every interval, burst integer) RETURNS double precision
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  -- One statement, so two requests at the same moment cannot both take the last token. The clock
  -- and not now(): the statement may have waited for the row.
  INSERT INTO rate_limits AS r VALUES (name, clock_timestamp() + every)
  ON CONFLICT (bucket) DO UPDATE SET full_at = greatest(r.full_at, clock_timestamp()) + every
    WHERE r.full_at <= clock_timestamp() + every * (burst - 1);
  IF FOUND THEN
    -- A full bucket and no bucket are the same thing. Now and then, throw the full ones away.
    IF random() < 0.01 THEN
      DELETE FROM rate_limits WHERE bucket IN (
        SELECT bucket FROM rate_limits WHERE full_at < clock_timestamp()
         LIMIT 1000 FOR UPDATE SKIP LOCKED);
    END IF;
    RETURN 0;
  END IF;
  RETURN greatest(0.001, extract(epoch FROM
    (SELECT full_at FROM rate_limits WHERE bucket = name)
      - clock_timestamp() - every * (burst - 1)));
END $$;

REVOKE EXECUTE ON FUNCTION create_api_key(text, text, bytea, text[], interval, uuid),
  list_api_keys(), revoke_api_key(uuid, uuid), auth_api_key(bytea),
  take_token(text, interval, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION create_api_key(text, text, bytea, text[], interval, uuid),
  list_api_keys(), revoke_api_key(uuid, uuid), auth_api_key(bytea),
  take_token(text, interval, integer) TO plimsoll_app;
