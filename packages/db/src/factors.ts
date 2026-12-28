/** Factor sets in and out of the database. A set is never edited: a correction is a new set. */
import { type Factor, sha256 } from "@plimsoll/engine";
import type { FactorSet } from "@plimsoll/factors";

import { type Pool, transaction, type Tx } from "./client.ts";

/** `uk-ghg-2026` belongs to the family `uk-ghg`: one publisher's editions, one per year. */
export const familyOf = (setId: string): string => setId.replace(/-\d{4}(-r\d+)?$/, "");

export async function loadFactorSets(
  owner: Pool,
  sets: readonly FactorSet[],
  supersedes: Readonly<Record<string, string>> = {},
): Promise<void> {
  await transaction(owner, async (tx) => {
    for (const { factors, ...details } of sets) {
      const contentHash = sha256({
        details: JSON.stringify(details),
        factors: factors.map((factor) => JSON.stringify(factor)),
      });
      const existing = await tx.query<{ content_hash: string }>(
        "SELECT content_hash FROM factor_sets WHERE id = $1",
        [details.id],
      );
      if (existing.rows[0]) {
        if (existing.rows[0].content_hash === contentHash) continue;
        throw new Error(`factor set ${details.id} differs from the one recorded under this id`);
      }
      await tx.query(
        `INSERT INTO factor_sets (id, family, details, content_hash, supersedes_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [details.id, familyOf(details.id), details, contentHash, supersedes[details.id] ?? null],
      );
      await tx.query(
        `INSERT INTO emission_factors
         SELECT f->>'id', f->>'factorSet', f->>'mode', f->>'category', f->>'stage',
                (f->>'value')::numeric, f->>'unit', f->'distance'->>'basis',
                (f->'distance'->>'stated')::boolean, f->>'quality',
                daterange((f->>'validFrom')::date, (f->>'validTo')::date), f->>'sourceRef'
           FROM jsonb_array_elements($1::jsonb) f`,
        [JSON.stringify(factors)],
      );
    }
  });
}

/** The editions in use now: the family's sets that no later set corrects. */
export async function currentFactorSets(tx: Tx, family: string): Promise<string[]> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM factor_sets s WHERE family = $1
        AND NOT EXISTS (SELECT 1 FROM factor_sets n WHERE n.supersedes_id = s.id)
      ORDER BY id`,
    [family],
  );
  return rows.map((row) => row.id);
}

/** Gives back exactly the factor that was loaded, digit for digit, because its text is hashed. */
export async function readFactors(tx: Tx, setIds: readonly string[]): Promise<Factor[]> {
  const { rows } = await tx.query<{ factor: Factor }>(
    `SELECT jsonb_build_object(
              'id', id, 'factorSet', factor_set_id, 'mode', mode, 'category', category,
              'stage', stage, 'value', value::text, 'unit', unit,
              'distance', CASE WHEN distance_basis IS NULL THEN NULL ELSE
                 jsonb_build_object('basis', distance_basis, 'stated', distance_stated) END,
              'quality', quality, 'validFrom', lower(valid_during), 'validTo', upper(valid_during),
              'sourceRef', source_ref) AS factor
       FROM emission_factors WHERE factor_set_id = ANY ($1)`,
    [setIds],
  );
  return rows.map((row) => row.factor);
}
