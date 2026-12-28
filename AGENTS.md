# Working in this repository

Rules for anyone changing this code, human or AI assistant. Every rule names the check that enforces it. A rule without a check is only a wish: add the check first, then the rule.

Decisions that rejected a reasonable alternative are in [docs/adr/](docs/adr/).

## Layout

```text
packages/engine/           # the calculation library: pure, no I/O
├── src/rational.ts        # exact fractions on BigInt
├── src/decimal.ts         # decimal text in, one rounding out
├── src/model.ts           # legs, hubs, factors, results and refusals
├── src/units.ts           # exact conversions: kg, short tons, miles
├── src/factors/select.ts  # one factor or a refusal, never a fallback
├── src/method/            # calculate.ts: one element; distance.ts; chain.ts: totals and run hash
├── src/canonical.ts       # one text form per value, and its SHA-256
└── test/support/synthetic.ts  # invented factors, for tests only
packages/factors/          # bundled factor sets, generated; see its README
├── data/                  # one JSON file per publisher and edition
└── test/vectors/          # golden vectors
tools/                     # Python: extract_factors.py, check_vectors.py
scripts/architecture.test.ts  # the canaries: one deliberately bad snippet per rule
```

## Rules

| # | Rule | Enforced by |
|---|---|---|
| 1 | The engine reads no clock, network, environment or randomness, and imports only its own files and `createHash` | ESLint `engine-is-pure`, with canaries |
| 2 | Quantities in the engine are `Rational` or decimal strings, never JavaScript numbers | ESLint `exact-arithmetic`, with canaries |
| 3 | A missing, ambiguous or mismatched factor is refused. Nothing is substituted | `packages/engine/test/method.test.ts` |
| 4 | An emission is rounded once, and a total equals the sum of its rows | `packages/engine/test/properties.test.ts` |
| 5 | The same inputs give the same answer and hash, in any order | `packages/engine/test/properties.test.ts` |
| 6 | Fuel burnt alone is never reported as a total | `packages/engine/test/method.test.ts` |
| 7 | Every bundled factor names its source, version, licence and validity | `packages/factors/test/factors.test.ts` |
| 8 | The engine matches a second implementation on every golden vector, digits and input hash | `packages/factors/test/vectors.test.ts`, `tools/check_vectors.py` in `pr.yml` |
| 9 | Every architecture rule has a canary that keeps failing | `scripts/architecture.test.ts` |
| 10 | Code is lint-clean, formatted and type-checked; coverage stays at or above 95% | `pr.yml`, each `vitest.config.ts` |
| 11 | No secrets in any commit, no dependency with a known high-severity vulnerability | gitleaks over the full history and `pnpm audit` in `pr.yml` |

## Practice

- Work on a branch, open a pull request, and merge when CI is green.
- Before pushing, scan the commits for secrets: `uvx pre-commit run gitleaks-history --hook-stage manual`. The plain `gitleaks` hook sees staged changes only.
- The README claims only what CI enforces or a committed result shows. Anything else is marked "not run yet" or "not deployed".
- Say "aligned with ISO 14083". Never "certified" or "compliant".
- fast-check 5 is asynchronous: `await fc.assert(...)`, or a failing property goes unnoticed. ESLint `no-floating-promises` enforces it.
- Never edit `packages/factors/data` by hand. Change `tools/extract_factors.py` and run it; `--check` compares with the sources.
- Cite the GLEC Framework section beside each rule of the method. Do not copy its tables or examples.
- When you add a rule that protects a number, break it on purpose once and see a test fail.
