/** Keys with which programs use the API. Nothing here is specific to HTTP. */
import { createHash, randomBytes } from "node:crypto";

import { one, type Pool, withTenant } from "./client.ts";
import { isoUtc } from "./reports.ts";

/** What a key may do. Managing keys is not among them: a stolen key cannot make another. */
export const SCOPES = ["ledger:read", "shipments:write", "calc-runs:write"] as const;
export type Scope = (typeof SCOPES)[number];

export const KEY_STATUSES = ["active", "expired", "revoked"] as const;

export interface ApiKey {
  readonly id: string;
  readonly name: string;
  readonly prefix: string;
  readonly scopes: readonly Scope[];
  readonly createdAt: string;
  readonly expiresAt: string | null;
  readonly lastUsedAt: string | null;
  readonly revokedAt: string | null;
  readonly status: (typeof KEY_STATUSES)[number];
}

/** Recognisable, so that a secret scanner can find a key that was committed somewhere. */
const START = "plimsoll_";

/**
 * A plain SHA-256 is right here and would be wrong for a password: the key is 256 random bits,
 * so there is nothing to guess and no reason to make guessing slow.
 */
const digest = (token: string): Buffer => createHash("sha256").update(token).digest();

/** The answer holds the key itself. It is not stored and cannot be shown again. */
export const createApiKey = (
  pool: Pool,
  tenantId: string,
  key: {
    readonly name: string;
    readonly scopes: readonly Scope[];
    readonly expiresInDays: number | null;
  },
  createdBy: string,
): Promise<{ id: string; token: string }> => {
  const token = START + randomBytes(32).toString("base64url");
  return withTenant(pool, tenantId, async (tx) => {
    const { id } = await one<{ id: string }>(
      tx,
      "SELECT create_api_key($1, $2, $3, $4, make_interval(days => $5), $6) AS id",
      [
        key.name,
        token.slice(0, START.length + 6),
        digest(token),
        [...new Set(key.scopes)],
        key.expiresInDays,
        createdBy,
      ],
    );
    return { id, token };
  });
};

export const listApiKeys = (pool: Pool, tenantId: string): Promise<ApiKey[]> =>
  withTenant(pool, tenantId, async (tx) => {
    const { rows } = await tx.query<ApiKey>(
      `SELECT id, name, prefix, scopes, ${isoUtc("created_at")} AS "createdAt",
              ${isoUtc("expires_at")} AS "expiresAt", ${isoUtc("last_used_at")} AS "lastUsedAt",
              ${isoUtc("revoked_at")} AS "revokedAt",
              CASE WHEN revoked_at IS NOT NULL THEN 'revoked'
                   WHEN expires_at <= now() THEN 'expired' ELSE 'active' END AS status
         FROM list_api_keys()`,
    );
    return rows;
  });

export const revokeApiKey = (
  pool: Pool,
  tenantId: string,
  id: string,
  revokedBy: string,
): Promise<boolean> =>
  withTenant(
    pool,
    tenantId,
    async (tx) =>
      (await one<{ found: boolean }>(tx, "SELECT revoke_api_key($1, $2) AS found", [id, revokedBy]))
        .found,
  );

/** Null for a key that is unknown, revoked or expired. */
export async function readApiKey(
  pool: Pool,
  token: string,
): Promise<{ readonly id: string; readonly tenantId: string; readonly scopes: Scope[] } | null> {
  const { rows } = await pool.query<{ id: string; tenantId: string; scopes: Scope[] }>(
    `SELECT id, tenant_id AS "tenantId", scopes FROM auth_api_key($1)`,
    [digest(token)],
  );
  return rows[0] ?? null;
}
