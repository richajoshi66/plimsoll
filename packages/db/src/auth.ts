/** Passwords and sessions. Nothing here is specific to HTTP. */
import { createHash, randomBytes, scrypt, type ScryptOptions, timingSafeEqual } from "node:crypto";

import { one, type Pool, transaction } from "./client.ts";

export const ROLES = ["admin", "analyst", "auditor"] as const;
export type Role = (typeof ROLES)[number];

export interface Session {
  readonly userId: string;
  readonly email: string;
  readonly tenantId: string;
  readonly role: Role;
}

/** One of the settings recommended in OWASP's Password Storage Cheat Sheet: 32 MiB per attempt. */
const COST = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const SESSION_LIFETIME = "12 hours";

const derive = (password: string, salt: Buffer, options: ScryptOptions): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, 32, options, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });

/** The cost is stored with the hash, so it can be raised later without locking anyone out. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, COST);
  return ["scrypt", COST.N, COST.r, COST.p, salt.toString("base64"), key.toString("base64")].join(
    "$",
  );
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, n, r, p, salt = "", key = ""] = stored.split("$");
  if (scheme !== "scrypt") throw new Error("unknown password scheme");
  const cost = { ...COST, N: Number(n), r: Number(r), p: Number(p) };
  const actual = await derive(password, Buffer.from(salt, "base64"), cost);
  const expected = Buffer.from(key, "base64");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const digest = (token: string): Buffer => createHash("sha256").update(token).digest();

let decoy: Promise<string> | undefined;

/** Returns a new session token, or null. Unknown address and wrong password look the same. */
export async function signIn(pool: Pool, email: string, password: string): Promise<string | null> {
  const { rows } = await pool.query<{ user_id: string; password_hash: string }>(
    "SELECT * FROM auth_credentials($1)",
    [email],
  );
  // Do the same work for an unknown address, or the response time would give it away.
  const stored = rows[0]?.password_hash ?? (await (decoy ??= hashPassword("decoy")));
  const matches = await verifyPassword(password, stored);
  if (!rows[0] || !matches) return null;
  const token = randomBytes(32).toString("base64url");
  const opened = await pool.query<{ opened: boolean }>(
    "SELECT auth_open_session($1, $2, $3) AS opened",
    [rows[0].user_id, digest(token), SESSION_LIFETIME],
  );
  return opened.rows[0]?.opened === true ? token : null;
}

export async function readSession(pool: Pool, token: string): Promise<Session | null> {
  const { rows } = await pool.query<Session>(
    `SELECT user_id AS "userId", email, tenant_id AS "tenantId", role FROM auth_session($1)`,
    [digest(token)],
  );
  return rows[0] ?? null;
}

export async function signOut(pool: Pool, token: string): Promise<void> {
  await pool.query("SELECT auth_close_session($1)", [digest(token)]);
}

/** Runs as the owner: the application cannot create accounts. */
export async function createUser(
  owner: Pool,
  user: { email: string; password: string; tenantId: string; role: Role },
): Promise<string> {
  const hash = await hashPassword(user.password);
  return transaction(owner, async (tx) => {
    const { id } = await one<{ id: string }>(
      tx,
      "INSERT INTO users (email, password_hash) VALUES (lower($1), $2) RETURNING id",
      [user.email, hash],
    );
    await tx.query("INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1, $2, $3)", [
      user.tenantId,
      id,
      user.role,
    ]);
    return id;
  });
}
