# 4. Bundle only openly licensed factors, and work our own examples

Date: 2026-12-28. Status: accepted.

## Context

The GLEC Framework is the method this project follows, and it has the richest set of freight factors and worked examples. Its terms (v3.3, inside front matter) allow reproduction for educational or non-profit purposes with acknowledgement. Commercial use needs written permission. This repository is licensed under Apache-2.0, which passes on the right to commercial use.

## Options considered

1. **Copy GLEC tables with an acknowledgement.** This project is educational, but everyone who reuses the repository would receive a permission we cannot give.
2. **Ask Smart Freight Centre for permission.** Possible later. The project should not wait for it.
3. **Bundle openly licensed sets, cite GLEC by section, and let users load other factors themselves.**

## Decision

Option 3. Two publishers qualify:

- **UK Government conversion factors**, under the Open Government Licence v3.0: commercial reuse is allowed and attribution required.
- **US EPA Emission Factors Hub.** EPA's data licence says its data is in the US public domain unless marked otherwise. EPA's general website disclaimer is more cautious about commercial use of documents. We bundle two rows of data, record both statements here, and do not claim anything about copyright outside the United States.

Golden vectors use these published factors with shipments we made up. Only the first, 5 tonnes over 100 km, is a publisher's own example. The expected values are calculated by a separate Python script with its own exact fractions, so the engine is checked against a second implementation, not against itself.

## Consequences

- There are no bundled factors for hubs or inland waterways. The engine refuses those elements until a user supplies a factor.
- Two implementations by the same author can share a misreading of the method. The vectors prove the arithmetic, not the interpretation. The citations are there so a reader can check the interpretation.
- Attribution has to be shown wherever the factors are, including in the web interface.
