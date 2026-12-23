# How access decisions work

A decision combines every matching grant, then removes whatever a restriction forbids. This page fixes the exact order, the rules for writes and the behavior when a value is missing.

## Order of evaluation

| Step | Check                                                         | If it fails                                                                         |
| ---- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 1    | The session or token is valid for this audience and workspace | 401, or 404 for the workspace                                                       |
| 2    | The member and workspace are active                           | 403                                                                                 |
| 3    | The token's scopes cover the action                           | 403 with the missing scopes                                                         |
| 4    | At least one grant names the action                           | 403                                                                                 |
| 5    | The sign-in is recent and strong enough                       | auth.step\_up\_required                                                             |
| 6    | A grant's condition matches the record                        | 404 if it cannot be read, otherwise 403                                             |
| 7    | Every restriction passes                                      | 404 if the record cannot be read, otherwise 403 with the message of the restriction |
| 8    | Every changed field is covered                                | 422 naming the field                                                                |
| 9    | The new record state is allowed                               | 403                                                                                 |

Steps 1 to 5 need no record, so they run before any data is read. Nobody is asked for a second proof for something that they may not do ([S-042](../../specs/S-042-hand-out-and-explain-access.md), "Limits"). Steps 6 and 7 are part of the SQL. For a delegated request, step 4 and steps 6 to 9 must pass for the subject and for each actor of the chain (RFC 22 rule 31). Step 5 is for a person alone: an agent or a token cannot give that proof.

## Examples

Ana is in team Red. She has `Agent`, which can update tickets in her teams except `billingNotes`, and `Billing`, which can update only `billingNotes` on any ticket. A restriction freezes closed tickets.

| Ana tries to                           | Result                     | Reason                                        |
| -------------------------------------- | -------------------------- | --------------------------------------------- |
| Change `title` on a Red ticket         | Allowed                    | `Agent` matches and covers the field          |
| Change `billingNotes` on a Blue ticket | Allowed if she can read it | `Billing` has no condition                    |
| Change `title` on a Blue ticket        | Refused                    | `Billing` matches, but does not cover `title` |
| Change both fields on a Red ticket     | Allowed                    | Each field is covered by a matching grant     |
| Change `title` on a closed Red ticket  | Refused                    | The restriction wins                          |
| Move a Red ticket to team Blue         | Refused                    | After the change, no grant covers `team`      |

The planner must never combine the record from one grant with the fields from another.

## Two conditions on a write

An update grant has two conditions:

- **`where`** is tested on the record before the change.
- **`check`** is tested on the record after it. It is the same as `where` unless stated.

To hand a ticket to another team, a role can set a wider `check`, or the application can offer a `ticket.transfer` action with its own permission.

| Operation     | where    | check               | Fields                          |
| ------------- | -------- | ------------------- | ------------------------------- |
| Create        | Not used | Tested              | Supplied fields must be allowed |
| Update        | Tested   | Tested              | Changed fields must be allowed  |
| Delete        | Tested   | Not used            | Not used                        |
| Custom action | Tested   | Tested if it writes | Taken from its input definition |

Details that prevent surprises:

- Sending a field with its current value still counts as changing it. Otherwise, the answer would reveal hidden values.
- Defaults and calculated fields are set by the system and need no field access.
- If a required field is hidden from a role and has no default, the build warns that the role cannot create the record. It also warns when a role can read every record of a collection but only some of its required parent, such as all messages but only some tickets (AUT-17).
- `where` is also part of the final `UPDATE`, beside the record version (DAT-06), so a late change cannot slip through. A custom action needs only its own permission for the writes it declares, and the actions it calls are checked separately (BEH-19).

## Missing values

Conditions are either true or false, with fixed rules for empty values (DAT-21). Under those rules, `team is not Blue` is true for a ticket with no team. That suits a search filter, but would be a leak in an access rule.

The access compiler therefore adds one step. Any comparison that an empty value could satisfy also requires the value to be present, including under `not`.

| Rule as written          | Rule as compiled                                        |
| ------------------------ | ------------------------------------------------------- |
| not (team = Blue)        | `team` is present and is not Blue                       |
| Every approver is active | There is at least one approver, and every one is active |
| `team` is empty          | Unchanged, because it asks for absence                  |

Search filters, workflow guards and automation keep the ordinary rules. Explain shows each added test.

A condition that names a removed or retained field cannot be tested. A grant with one is inactive, and a restriction with one refuses. Both are reported.

## Scopes, groups and teams

Today a role counts in the whole workspace. Roles for a part of it are planned (AUT-07), and described here: an assignment can apply to the whole workspace or to one record of a type marked as a scope, such as a project or team.

- Scope types can form one declared tree, up to five levels deep. The core stores its path and moves a branch in one transaction, up to a size limit (DAT-18). A role given on a parent applies below it. It never applies upward.
- A user's scopes are expanded when the request starts and passed as parameters. Above 500 scope IDs, the query uses the stored path.
- Groups are flat in the core. A group holds members, and roles are given to groups or members.
- Nested groups come from a plugin or a directory, which expands them before writing membership.
- A **team** is ordinary data that a plugin can publish as an attribute.

## Limits on conditions

| Limit                                                       | Default                                  |
| ----------------------------------------------------------- | ---------------------------------------- |
| Comparisons, nesting, list values, relations crossed        | 100, 8, 500 and 2, as for all conditions |
| Conditional grants per permission and person, after merging | Warn at 20, refuse at 50                 |

Conditions cannot call functions or use text search. The current time is fixed once per request.

## Drafts, locales and releases

This comes with drafts. A grant can then also name layers, such as "published only" or "drafts in French". This rule runs before layers resolve, so a reader without draft access sees the published record instead of nothing. Without a layer rule, a grant covers published content only.

## Depends on

- AUT-01, AUT-02: the role model and compiled access.
- DAT-06, DAT-11, DAT-21: record versions, one condition language and its rules for empty values.
- DAT-18: the stored path of declared trees.
- IDN-02: the principal supplies member, groups and attributes.
- CON-02, CON-03: shared errors and rejection of unknown fields.

## Affects

- Data: the access compiler adds presence tests, and layered reads accept a layer rule.
- Behavior: actions declare risk, sign-in needs and which fields they write.
- Connectivity: all edges return the same codes for each step.
- AIN-02: an agent's result needs both subject and actor to pass.
