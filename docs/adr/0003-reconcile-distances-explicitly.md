# 3. Every factor says which distance it expects

Date: 2026-12-28. Status: accepted.

## Context

A distance can be the shortest feasible route, the great circle, or what the vehicle really drove. A factor is built on one of them. Multiplying a factor by the wrong kind of distance gives a plausible number that is wrong by 5 to 15 per cent.

GLEC v3.3 corrects this with a distance adjustment factor. But some published factors already contain a correction. The UK's air freight factors include 8% for indirect routing (2026 methodology paper, paragraph 8.38), so adding GLEC's allowance on top would count the detour twice.

## Options considered

1. **One adjustment per mode, always applied.** Counts the detour twice for UK air freight, and when the user supplies the actual distance.
2. **Leave it to the user.** The error is invisible in the result.
3. **Record the expected distance on the factor and the supplied distance on the leg, and adjust only when they differ.**

## Decision

Option 3. General adjustments are used only from planned to actual distance: 1.05 for road and 1.15 for sea. GLEC says none is needed on inland waterways and offers no general value for rail; the rail result is unadjusted and says so. Pairs that cannot be reconciled without another input, such as an actual flight distance with a great-circle factor, are refused.

When a publisher does not state the distance its factor is built on, our reading is stored with `stated: false`, and every result that uses it carries `factor_distance_basis_assumed`.

## Consequences

- The adjustment and any assumption are part of the result, so they appear in the lineage.
- The road value comes from GLEC's worked example for chemical transport, not from a rule for all road freight. The Road chapter allows a general estimate without naming one. The result is marked `default_distance_adjustment` for that reason.
- Changing any of these values is a new method version.
