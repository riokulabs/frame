# Schema builder, accessibility and embedding

The schema builder edits a list of named operations, not files directly. The same list can be replayed on a newer schema, which is how conflicts are handled (EXP-11). Version 1 has the local builder. The hosted one, with its Git writer, comes later. This page also covers accessibility, branding, language and use outside the admin.

## Builder flow

| State   | Local, version 1                                                             | Hosted, later                                                     |
| ------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Draft   | Operations held in the page                                                  | Operations saved as a proposal in the control plane               |
| Preview | File diff, planned SQL for both engines, warnings                            | Same                                                              |
| Apply   | Write files, update the pending migration, apply to the development database | Push a branch and open a pull request                             |
| Review  | Normal Git tools                                                             | Link and check status shown in the builder                        |
| Done    | Reload                                                                       | Merged, then marked live when the running schema hash includes it |

The preview needs no database, because it compares two compiled models (DAT-04). Destructive operations need the field name typed in. The preview also lists what refers to a changed field: views, rules, permissions and declared plugin references. Hand-written code cannot be listed with certainty, so the type check in CI covers it.

Parts defined in TypeScript, such as hooks, are shown as read-only with a file link.

## Conflicts

A proposal stores the commit and file hashes it started from. If the target has moved:

1. Load the new schema and replay the operations by stable ID.
2. If each one still applies, show the new diff and continue.
3. If both sides changed the same property of the same ID, show the two values.
4. If the target of an operation was deleted, ask to drop the operation or restore the field.
5. Regenerate the migration. It is never merged by hand.

The writer updates its own branch only and never pushes to the main branch. It uses an installation token limited to one repository. The person who opened the proposal is named in the commit. The local builder is absent from production builds. A hosted builder appears only to members of the system workspace, since schema is shared by all workspaces. It is absent when no writer is installed, so production cannot change its own schema (DAT-03).

The version 1 builder covers collections, fields, relations and components ([S-064](../../specs/S-064-put-a-page-together.md)). Groups and labels follow once a schema file can hold them ([S-020](../../specs/S-020-read-the-schema-files.md)). Rules, states and hooks are edited in files, with a link from the builder.

## Accessibility

WCAG 2.2 level AA is a release condition for the admin and the component set (EXP-13). [WCAG 2.2](https://www.w3.org/TR/WCAG22/) adds AA criteria on hidden focus, dragging, target size and sign-in, which shape the design:

- Every drag has another way: "move up", "move to column", or a position field.
- Sticky headers and save bars never cover the focused control.
- Password managers and paste work on sign-in screens.
- Saves, failures and live changes are announced without moving focus.

Single-key shortcuts are off by default and can be changed. Lists are tables until a person enters grid navigation. Automated checks run on every component and main flow, but they find only some problems. Each release also needs a manual pass with a keyboard and two screen readers.

A plugin's `check` runs the automated tests on its components. The result is published with the plugin, not enforced on private ones.

## Branding, language and small screens

- **Theme:** colors, type, spacing and radius are CSS variables with a published list. Light, dark and high contrast ship. A theme that fails contrast is rejected by `check`, with an explicit override.
- **White label:** name, logo, icons, accent, mail sender and support link can differ per workspace. The accent has a contrast check. Custom CSS against internal class names is unsupported.
- **Language:** each package has message files per locale, loaded when needed. Labels in the schema, with one text per locale, are planned. Missing text falls back to the application's default, then English. Layout uses logical directions, so right-to-left works.
- **Time:** values are stored in UTC and shown in the person's zone, which is named beside the value when it differs from the workspace's.
- **Small screens:** all reading, search, single edits and approvals work at 320 CSS pixels. The builder, dashboards editing and wide bulk editing need a larger screen. Offline work is left to a plugin (UCS-07).

## Embedding and portals

| Need                                    | Use                                | Sign-in                         |
| --------------------------------------- | ---------------------------------- | ------------------------------- |
| Customer portal in React                | Headless kit plus your own styling | The portal's own realm (IDN-01) |
| Portal in another framework             | SDK alone                          | Same                            |
| One admin screen inside another product | Embed page in an iframe            | Short-lived embed token         |
| A form on a public site                 | Public action with limits          | None                            |

An embed is a separate route without navigation. It accepts only listed parent origins. The host page passes a token by message after an origin check, because cookies in a third-party frame are unreliable. The token names one screen, one workspace and the principal, and lasts 10 minutes. It can never exceed that principal (AUT-03).

The kit covers list state, forms, access and live updates. It has no colors, layout or admin routes. Admin components are public but are not promised as a design system for customers. The test for the kit is a small portal with no import from the admin.

## Depends on

- EXP-02: the two kinds of schema writer.
- DAT-05: replay works by stable ID.
- TEN-03: proposals live in the control plane.
- IDN-01: portals can use their own user system.
- AUT-03: embed tokens are limited to their principal.

## Affects

- DAT-02: migration names use UTC time and a slug, so branches do not collide.
- Trust: repository tokens and embed origins need control.
- Operations: the running schema hash must be readable.
- Identity: embed tokens are a new credential type.
