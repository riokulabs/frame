# Design direction

The admin should feel like a precise instrument. It is quiet by default, dense where work happens, and always able to say who changed something, where you are and why an action is blocked.

## Two ideas that carry the design

**Trace marks.** A narrow mark beside a row or field shows who made the last change. A solid bar is a person, two thin lines are an agent, dots are an automation rule and long dashes are an import (DSN-01). Shape carries the meaning, so it works without color, in print and in any customer's brand. The mark turns pale once you have seen the change. Every mark has a text equivalent. It reads from the commit record, so plugins get it without work (DAT-13).

**The place bar.** One bar at the top names the workspace and the environment. In the system workspace the bar is inverted, and the text says that no tenant records are here (DSN-02). An operator never has to rely on a small label.

Everything else stays plain: ruled panels instead of cards, no shadows on the page, one accent color, and shadows only for menus and dialogs.

## Principles

| Principle                | What it means in practice                                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Dense where work happens | Tables use 30 px rows. Forms use 36 px. Touch uses 52 px                                                         |
| Calm                     | At most one filled button in a view. Ordinary states use black or white icons. Color is for problems and choices |
| Keyboard first           | Every action has a command in the palette. Focus is always visible and never hidden by a fixed bar               |
| No surprises             | Rows never move or change under the reader. The list says how many changed and offers "Refresh" (DSN-12)         |
| Explain why              | A blocked action says the reason beside it, with "Explain" as the next step                                      |
| Trust                    | A count is shown only if it was really counted. An estimate says so                                              |
| Nothing is lost          | Typed text survives conflicts, expiry and errors                                                                 |
| One vocabulary           | "Publish" is called that on the button, in the message, in the log and in the API                                |

## Design for AI

Agents are coworkers in the record history, not a feature with its own look. There is no sparkle icon, gradient, glow or chat bubble.

- **Origin.** The agent trace mark and the agent's name appear wherever its work does. The person it acts for is always named (AUT-03).
- **Suggestions.** A suggestion sits beside the current value as old and new text, with "Use" and "Dismiss". It is never written into the field first. Using it is an ordinary save, by the person, with the suggestion recorded as the cause (DSN-10).
- **Confidence.** No percentage is shown. A number can look more certain than it is. We show what the suggestion was based on and what could not be checked.
- **Server facts and agent words stay apart.** The agent's reason is quoted and labeled. The plan comes from the server's dry run (AIN-07). They never share a paragraph.
- **Approval.** The screen shows what would change, what would follow and what cannot be undone. Focus starts on the heading, not on "Approve", and the button names the count (DSN-11). Approval happens only here, for one exact request (AIN-06).
- **Untrusted text.** Text from outside is marked where an agent used it. Links and images in agent text do not load automatically (AIN-05).
- **Speed.** Agent work has no typing animation. It shows a step list and a result.

## Writing

Use sentence case and plain verbs. An error says what happened, what was kept and what to do next, followed by its code (DEV-09). It does not apologize or blame. Use names that people know, such as "work order", not `work_order`. Monospace is only for code, IDs and record numbers.

## Docs site

- It uses the same tokens, with 16 px text and lines of at most 75 characters.
- Each page starts with the answer, then a complete example, then details.
- Every example shows its file name, can be copied whole, and has run in CI (DEV-10).
- PostgreSQL and MariaDB differences appear as tabs. The choice is remembered.
- Every page has a plain Markdown version for agents, and states the framework version it describes.
- No marketing on reference pages. The first page shows a schema file, the admin it creates and the API it serves.

## Command output

- Results go to standard output. Progress and warnings go to standard error.
- Color is optional. It is off when output is not a terminal, or when [`NO_COLOR`](https://no-color.org/) is set to any non-empty value. A command flag can turn it back on. Words and symbols carry the meaning alone.
- Use the 16 terminal colors, not brand hex values, because the terminal's theme belongs to the user.
- Animate nothing in CI. `--json` prints data only (DEV-03).
- Say what changed, then the next command. Stay silent about steps that did nothing.

```
$ fw check
schema      14 collections, no changes
plugins     11 resolved
migration   pending: estimated-hours

error migration.unfinished
  migrations/pending.ts
  An unfinished migration cannot be merged.
  Fix: fw migrate finish
```

## Depends on

- DAT-13: trace marks read the commit record.
- TEN-03: the system workspace needs its own appearance.
- AUT-03: every agent has a person it acts for.
- AIN-05, AIN-06, AIN-07: approval and dry-run rules.
- DEV-03, DEV-09, DEV-10: output modes, errors and tested examples.

## Affects

- Experience: list refresh, focus order and approval screens.
- DAT-13: a record view needs the last change per field, not only per record.
- AIN-10: stored origin supplies the text beside an agent mark.
- Documentation: page structure and Markdown copies.
