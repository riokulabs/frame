# Design system

All appearance comes from token files. A customer changes one brand file, and contrast still passes, because the scale fixes lightness and takes only hue and chroma from the brand (DSN-04).

## Tokens

The format is the [Design Tokens Format Module 2025.10](https://www.designtokens.org/tr/2025.10/format/). It is a final Community Group report that calls itself stable, but it is not a W3C standard. Themes use the companion [Resolver Module](https://w3c.github.io/cg-reports/design-tokens/CG-FINAL-resolver-20251028/). That document names two different version values; we use `2025-10-01`, the one in its field table.

| Layer     | Example                   | Who may use it                             |
| --------- | ------------------------- | ------------------------------------------ |
| Primitive | primitive.accent.600      | Token files only                           |
| Semantic  | color.text.muted          | Admin, plugins, portals                    |
| Component | component.table.rowHeight | The component itself; themes may change it |

The token files will hold about 200 tokens. Small files will replace values for the dark theme, two densities and a brand. The build will turn them into CSS variables.

| Group                           | Values                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------ |
| Type                            | 12, 13, 14, 15, 16, 20, 26 and 34 px, stored in rem. Weights 400, 500, 600     |
| Space                           | 2, 4, 6, 8, 12, 16, 24, 32, 48, 64 px                                          |
| Density, row and control height | Compact 30 and 28, regular 36 and 32, touch 52 and 44 px                       |
| Radius                          | 4 px controls, 6 px groups, 8 px dialogs                                       |
| Elevation                       | None on the page, one shadow for overlays                                      |
| Motion                          | 90 ms for state, 160 ms for reveal. None if the person asks for reduced motion |
| Focus                           | 2 px ring, 2 px gap                                                            |

A brand font without equal-width figures is refused, since number columns would not line up.

## Color rules

A script will compute every declared pair, in both themes, with the formula in [WCAG 2.2](https://www.w3.org/TR/WCAG22/).

| Pair                         | Needed   |
| ---------------------------- | -------- |
| Main text on work area       | 7 (ours) |
| Secondary text on work area  | 4.5      |
| Quietest text on hovered row | 4.5      |
| Text on filled button        | 4.5      |
| Focus ring on work area      | 3        |
| Control outline on frame     | 3        |

- A very light brand color becomes darker on buttons. The exact color stays in the logo.
- Status marks differ in lightness as well as hue. They pass simulated red-blind and green-blind separation. They still always carry an icon and a word.
- The eight chart colors pass for neighboring series. Four fall below 3:1 on white, so charts always have labels or a table. Use at most three in scatter charts.
- Dividers and disabled controls are exempt and listed as such.

None of this is built yet. The high-contrast theme that Experience promises and right-to-left samples still have to be designed.

## Component base

The admin uses React (EXP-03), so the base is React Aria Components (DSN-05).

| Library                                                | License and latest version          | Fit                                                                                             |
| ------------------------------------------------------ | ----------------------------------- | ----------------------------------------------------------------------------------------------- |
| [React Aria Components](https://react-aria.adobe.com/) | Apache-2.0, 1.23.0, 2 December 2026 | Over 50 components, including table, dates and drag and drop. Translations in over 30 languages |
| [Base UI](https://base-ui.com/react/overview/releases) | MIT, 1.10.0, 18 December 2026       | Clean and active. Its list shows no table, date picker or tree                                  |
| Radix                                                  | MIT, 1.9.1, 17 December 2026        | Maintained. Component coverage not compared here                                                |
| Ark UI                                                 | MIT, 5.40.3, 10 December 2026       | Also for Svelte, which we do not need                                                           |

Versions and licenses come from the npm registry on 2026-12-22. If React were ever dropped, Ark would be the first to compare.

Only our own package imports React Aria. Plugins see our components, so the base can be replaced (EVO-01).

Styling is ordinary CSS built ahead of time, with cascade layers and variables (DSN-06). Styles created at runtime are rejected because they conflict with a strict content security policy and add work per render. Portals may use any styling with the headless kit (EXP-12), and can import our tokens.

## Components

| Group    | The kit provides                                                                 | Plugins may add                |
| -------- | -------------------------------------------------------------------------------- | ------------------------------ |
| Frame    | Place bar, navigation, command palette                                           | Items and commands             |
| Data     | Table, list, condition builder, saved views, pagination                          | Columns, layouts, bulk actions |
| Forms    | Fields, field row with trace gutter, conflict chooser, relation picker, save bar | Field editors and cells        |
| Feedback | Note, status, message, progress, empty and error states                          | Text only                      |
| Review   | Difference view, version list, plan view, access path                            | Extra evidence rows            |
| Overlay  | Dialog, menu, popover, side panel                                                | Content only                   |
| Charts   | Bar, line, stat, table                                                           | Dashboard widgets              |

## Required states

Every component that shows data supports all of these (DSN-08).

| State                | Rule                                                                                                |
| -------------------- | --------------------------------------------------------------------------------------------------- |
| Loading              | Appears after 300 ms and keeps the final height                                                     |
| Empty                | Different for "nothing yet" and "filter too narrow"                                                 |
| Error                | What failed, what was kept, retry, code                                                             |
| No permission        | A field you may never read is absent. A field hidden only on this record says "Hidden", never blank |
| Read-only            | Plain text with the reason, not a gray input                                                        |
| Out of date          | Names the new version and offers to compare                                                         |
| Waiting for approval | Shows the proposed value beside the saved one                                                       |
| Suggested            | Old and new text with an agent mark                                                                 |

## Accessibility

WCAG 2.2 AA is a release condition (EXP-13). Beyond that rule:

- Targets are at least 24 px, and 44 px in touch density. Smaller checkboxes need 24 px of clear spacing.
- Every drag has a button or menu route.
- Status messages are announced without moving focus.
- Tables are real tables until a person enters grid navigation.
- Custom shapes keep a visible form in forced-colors mode.

## Depends on

- EXP-03, EXP-05: React and the slot model.
- EXP-12, EXP-13: headless kit and accessibility level.
- EVO-01: the UI kit is a versioned contract.
- AUT-08: hidden values are marked in replies.

## Affects

- EXP-03: React Aria counts against the 300 KB first load.
- DEV-03: `fw check` runs the token and plugin rules.
- AUT-02: replies must separate "hidden" from "empty".
