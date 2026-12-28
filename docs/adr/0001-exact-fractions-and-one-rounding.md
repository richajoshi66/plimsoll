# 1. Exact fractions, and one rounding at the end

Date: 2026-12-28. Status: accepted.

## Context

An auditor must be able to repeat any reported number to the last digit, on another machine, years later. JavaScript numbers are binary fractions: `0.1 + 0.2` is not `0.3`, and the result of a long sum depends on its order. Conversions make it worse. One mile is exactly 1.609344 km and one short ton exactly 0.90718474 t, but dividing by either does not end in decimal.

## Options considered

1. **JavaScript numbers, rounded for display.** Fast and simple. Two runs that add legs in a different order can disagree in the last digits, so hashes would not match.
2. **A decimal library with fixed precision.** Exact for sums and products, but every division rounds, and the precision setting silently becomes part of the method.
3. **PostgreSQL `numeric`, calculating in SQL.** Exact in the same way as option 2, and it puts the method where it cannot be tested as a pure function.
4. **Fractions of two `BigInt`s.** Nothing is ever rounded until we say so. It needs about 50 lines and no dependency.

## Decision

Option 4. Inputs arrive as decimal strings and become fractions. The only rounding is to 6 decimal places of a kilogram, half to even, when a ledger amount is written. Totals add those rounded amounts, so a total always equals the sum of the rows beneath it.

Lint forbids `Number`, `Math`, `parseFloat`, unary plus and decimal literals in the engine.

## Consequences

- Adding, grouping and converting in any order gives the same answer. Property tests check this.
- A total can differ from the unrounded sum by up to half a millionth of a kilogram per amount. That is the price of a total that matches its drill-down.
- Fractions are slower than machine arithmetic. The cost has not been measured yet; it will be, with the first import benchmark.
- Great-circle distances need trigonometry, which has no exact answer. They will be calculated outside the engine and passed in as a recorded input.
