# 8. Experience

Experience is what people see and use.

**The admin comes after version 1, as a plugin** ([ADR 13](../../decisions/adr/0013-drafts-languages-and-admin-come-later.md)). Where these pages say "version 1" or "First apps", they mean the first version of the admin.

## Main parts

| Part                      | What it covers                                                        |
| ------------------------- | --------------------------------------------------------------------- |
| Admin                     | Navigation, lists, forms and settings                                 |
| Schema builder            | Visual editing of the schema that lives in Git                        |
| UI extensions             | How plugins add screens and fields                                    |
| Views and dashboards      | Saved lists, reports and charts                                       |
| Live updates and presence | Changes shown as they happen. Showing who else is present is a plugin |
| Access and language       | Accessibility and translated interfaces                               |

## Connects to

- **Connectivity** is its only route to data.
- **Authorization** tells it what to show.
- **Data** supplies the schema that forms are built from.

## Direction so far

- The admin uses only the public API.
- Version 1 has a small local schema builder that writes files. Opening a pull request from a hosted builder comes later.
- Presence is a plugin that warns people about collisions. Version checks protect the data.

## Detail pages

- Admin architecture: how the admin loads, builds screens and handles new versions
- UI extensions: how plugins add interface parts without a rebuild
- Editing, views and live work: saving, conflicts, rich text, views, bulk work and live updates
- Schema builder and embedding: the builder, accessibility, branding, language and portals
- Screens and owners: every screen, who supplies it and how approval looks
- Design direction: principles, how AI work looks, writing, docs site and command output
- Design system: tokens, contrast results, component base and required states
- Design flows: the hard cases step by step, and rules for plugin screens
