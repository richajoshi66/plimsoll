# 13. A small design system with a gallery page

Date: 2026-12-28. Status: accepted.

## Context

The interface needs consistent, accessible components, and a place to see and check all of them.

## Options considered

1. **A component library** such as MUI or shadcn/ui. Much for free, and the look of many other products. The control for time travel would still be ours.
2. **Our own components, documented in Storybook.** The usual choice for a team. It is a second build with its own configuration, and more than 100 packages, for about a dozen components.
3. **Our own components, on one page of the app itself.**

## Decision

Option 3: `packages/ui`, shown at `/design`.

- Colours, sizes and type are tokens in one file. A check (`no-raw-colours`) fails on a colour anywhere else, in style sheets as well as in components, and on inline styles.
- Two colours have one meaning each: red is the load line, the moment being read; amber is something without a number.
- Charts are drawn as SVG on the server. There are two: a bar beside a number, and the history of the total. A chart library would be larger than the rest of the interface.
- The history interrupts its line where the ledger had no full total. It does not connect the points on both sides.
- Under the history is a native range input. Keyboard, touch and screen readers work without code of ours.
- Publications are evenly spaced in the drawing, not by date, so that each stop of the control lines up with its step. The date is written beside it.

## Consequences

- The gallery is tested like every other page: axe in both colour schemes, and no sideways scrolling on a phone.
- There are no pictures compared pixel by pixel yet. That is planned for milestone 6.
- Someone who needs a new component has to build it.
