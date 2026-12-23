# Screens and who supplies them

Core screens ship with the admin. Every optional feature brings its own screens through the same slots that other plugins use (EXP-05). If a screen below cannot be built that way, the slot contract is wrong.

## Core screens

| Screen                    | What it must show                                                                   | Serves         |
| ------------------------- | ----------------------------------------------------------------------------------- | -------------- |
| Sign-in and step-up       | Provider choice, second factor, and a prompt that returns to the interrupted action | IDN-06         |
| Consent                   | Which application or agent asks, for which workspace, and what it can do            | IDN-13         |
| Sessions and tokens       | Devices, last use, scope and revoke                                                 | IDN-04, IDN-11 |
| Members and invitations   | Roles, state, source of the account                                                 | IDN-10         |
| Sign-in providers         | Guided SSO setup, domain proof and a test before enabling                           | IDN-03         |
| Role editor               | Grants, conditions and field limits. It offers only what the editor may hand out    | AUT-11         |
| Access preview            | The admin as another role, read-only, with the reason for each hidden item          | AUT-14         |
| Agent grants              | Owner, limits, spending, last actions, stop one or stop all                         | AIN-08         |
| Audit                     | Commit records and security events, as two filters over one page                    | TRU-06         |
| Privacy requests          | Find a person's data, export, erase, and see what must be kept and why              | TRU-07, TRU-08 |
| Usage and limits          | Current use, recent rejections, and the setting that controls each limit            | SHR-02         |
| Failed jobs and schedules | Error code, attempts, input without secrets, retry                                  | BEH-11         |
| Batch results             | Progress, result per item, retry failures                                           | BEH-09         |
| Import                    | Column mapping, check stage, row errors as a download, result                       | DAT-37         |
| Files                     | Uploading, checking, ready and refused                                              | DAT-31         |
| Webhook deliveries        | Attempts, reply code, resend                                                        | CON-08         |
| Installed plugins         | Version, capabilities, declared access, active or not here                          | FND-15         |
| System status             | Versions, migrations, health and settings that differ from the default              | OPS-14         |

System status, installed versions and migrations appear only in the system workspace. In single mode, workspace screens are hidden and the one administrator sees both.

The plugin screen can activate a plugin for a workspace, but it cannot install one. Its text says "declares" and "checked", never "limited to", because plugins are not contained (TRU-09).

## Screens from first-party plugins

| Plugin               | Screens                                                        |
| -------------------- | -------------------------------------------------------------- |
| Held actions         | Approval inbox                                                 |
| Rules                | Rule builder, run history, test on past records                |
| States and clocks    | Workflow editor, reasons for a blocked move, clock on a record |
| Notifications        | Inbox and personal preferences                                 |
| Connections and sync | Health, reconnect, held conflicts, link history                |
| Drafts               | Compare, schedule, release contents                            |
| AI                   | Suggestions, review marks, usage                               |

## Approval screen

An approval is made only in our own signed-in interface, never in a chat client (AIN-06). The page shows, in this order:

1. The action and the records it affects
2. The stored plan: changes field by field, and outside effects such as emails
3. Who asked, and through which agent
4. The agent's own reason, in a separate box labeled as AI-written
5. When the request expires

Approve is disabled until the plan has loaded. If a record has changed since the request, approval is refused and a new plan is needed. What the person may not read is left out. The page says that there may be more whenever the action can touch something that they may not read, whether it does or not ([S-051.5](../../specs/S-051-run-an-action.md)). A policy can require step-up. There is no "approve all" for requests that have outside effects.

Without a holds plugin, an action that needs approval is refused (BEH-07). The admin then explains this and does not show an inbox.

## Showing text that cannot be trusted

Record content, agent reasons and imported text are always drawn as text. Links show their real host. Images from outside hosts are not loaded until the person asks. Text from an agent or a visitor can never appear in a dialog title, a button or a system notice, where it could pass as ours.

## Common states

Each screen supports the same set, supplied by the kit:

| State             | Rule                                                                    |
| ----------------- | ----------------------------------------------------------------------- |
| Loading           | Keep the layout still, and show a placeholder after 300 ms              |
| Empty             | Say why: no records, no match, or no access to any                      |
| Partial           | Name the part that failed. Show the rest (SHR-05)                       |
| Restricted value  | A lock and a label, not a blank                                         |
| Fallback language | A mark with the language shown (DAT-40)                                 |
| Read-only         | State the reason, such as an archived record or a workspace being moved |
| Error             | Plain text, code, number of the request and next step                   |

"No access" and "does not exist" use the same words for a single record. This keeps the server's rule that the two look alike.

## Which release has what

- **Version 1, with the first apps:** sign-in, members, roles, tokens, agent grants, jobs, batches, files, audit, status, local schema builder, approval inbox.
- **After version 1:** guided SSO setup, access preview, privacy requests, rule and workflow editors, sync conflicts.

A feature in the second group still works in version 1 through its actions and the command line. Only its screen comes later.

## Depends on

- EXP-05: all optional screens use slots.
- EXP-08: screens follow the access summary.
- AIN-06: approval binds one exact request.
- BEH-07: a plugin owns the approval inbox.
- AUT-14: preview and reasons use the real evaluator.
- BEH-09, DAT-37: batches and imports report per item.

## Affects

- AIN-07: plans need a stored form that this page can draw.
- AUT-08: replies must name restricted values.
- SHR-05: replies must name the parts that failed.
- Each branch above: its actions must give these screens what they show, since the admin has no private route.
