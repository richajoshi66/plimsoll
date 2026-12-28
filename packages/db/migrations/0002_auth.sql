-- People, their roles, and sessions. The application has no rights on these three tables: it can
-- only call the functions below, so a faulty query cannot list accounts or password hashes.

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL
);

CREATE TABLE memberships (
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  user_id   uuid NOT NULL REFERENCES users (id),
  role      text NOT NULL CHECK (role IN ('admin','analyst','auditor')),
  PRIMARY KEY (tenant_id, user_id)
);
CREATE INDEX ON memberships (user_id);

CREATE TABLE sessions (
  token_hash bytea PRIMARY KEY,            -- SHA-256 of the cookie; the cookie is not stored
  user_id    uuid NOT NULL,
  tenant_id  uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (tenant_id, user_id) REFERENCES memberships (tenant_id, user_id) ON DELETE CASCADE
);
CREATE INDEX ON sessions (user_id);

ALTER TABLE publications ADD FOREIGN KEY (published_by) REFERENCES users (id);

CREATE FUNCTION auth_credentials(address text) RETURNS TABLE (user_id uuid, password_hash text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT id, u.password_hash FROM users u WHERE email = lower(address)
$$;

-- Opens a session in the user's first tenant. False when the user belongs to none.
CREATE FUNCTION auth_open_session(person uuid, token bytea, lifetime interval) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM sessions WHERE user_id = person AND expires_at <= now();
  INSERT INTO sessions (token_hash, user_id, tenant_id, expires_at)
  SELECT token, m.user_id, m.tenant_id, now() + lifetime
    FROM memberships m WHERE m.user_id = person ORDER BY m.tenant_id LIMIT 1;
  RETURN FOUND;
END $$;

-- The role is read from the membership each time, so a changed role applies at once.
CREATE FUNCTION auth_session(token bytea)
  RETURNS TABLE (user_id uuid, email text, tenant_id uuid, role text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.id, u.email, m.tenant_id, m.role
    FROM sessions s
    JOIN memberships m ON m.tenant_id = s.tenant_id AND m.user_id = s.user_id
    JOIN users u ON u.id = s.user_id
   WHERE s.token_hash = token AND s.expires_at > now()
$$;

CREATE FUNCTION auth_close_session(token bytea) RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DELETE FROM sessions WHERE token_hash = token
$$;

REVOKE EXECUTE ON FUNCTION auth_credentials(text), auth_open_session(uuid, bytea, interval),
  auth_session(bytea), auth_close_session(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_credentials(text), auth_open_session(uuid, bytea, interval),
  auth_session(bytea), auth_close_session(bytea) TO plimsoll_app;
