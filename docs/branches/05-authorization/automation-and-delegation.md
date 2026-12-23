# Automations and delegated administration

Nothing runs without a named principal, and nobody can hand out access they do not have. Those two rules cover automations, jobs, plugins and administrators.

## Who background work runs as

| Work                                      | Runs as                       | When access is checked           |
| ----------------------------------------- | ----------------------------- | -------------------------------- |
| Export or bulk change started by a person | That person                   | At start and at every batch      |
| Scheduled publish of a record             | The person who scheduled it   | When scheduled and when it runs  |
| Automation rule                           | The rule's service account    | Every run                        |
| Webhook delivery                          | The webhook's service account | Every delivery                   |
| Agent task                                | Subject and agent together    | Every action                     |
| Migration, index build, cleanup           | System                        | Only in declared framework tasks |

Hooks, subscriptions and jobs of a plugin run as the plugin’s own system role, declared in its manifest (FND-20). That role is checked like any other, so it is not the system context described below. History records the person as cause and the plugin as writer. A job stores who asked, never a copy of their permissions. If that person is suspended, the job stops with `auth.principal_inactive` and appears in a review list. The workspace can hand the job to someone else.

### Automations

An automation should keep working when its author leaves, so it does not run as the author. This creates a risk: anyone who can edit it could borrow its access. Therefore:

- Saving a rule requires the editor to hold every grant of its service account.
- Choosing a stronger service account needs permission to use that account.
- Turning a rule on is a separate permission from editing it.
- The audit entry shows the service account as subject, the rule as cause, and the person whose change triggered it.
- An automation can read data its trigger person cannot. Its output must not go back to that person unless the rule says so. The builder warns about this.

### System context

System context skips grants, but not validation, workspace separation or audit. A plugin must declare each use in its manifest with a reason. The capability is absent unless it is declared, and `inspect` lists every use. Restrictions marked `always` apply even to system work, for example a legal hold.

## Giving out access

A person can assign a role only when they have `role.assign` in that scope and hold every grant in it. Comparing arbitrary conditions is not reliably possible, so the test is strict on purpose. For each grant they give, they must hold one with:

- the same or a wider scope;
- the same or a looser condition. The new grant may only repeat that condition, or add parts to it with "and";
- the same or more fields.

Anything the test cannot prove is refused, and the message names the grant. An owner always passes. [S-042.1](../../specs/S-042-hand-out-and-explain-access.md) has the exact rules.

The same test applies to creating roles, tokens, service accounts, automations, share links and directory mappings. All of them are ways to pass on access. Only a person can do any of this: an agent, a token or a service account is refused, whatever its person may do ([S-042.2](../../specs/S-042-hand-out-and-explain-access.md)).

Removing access also needs `role.assign`. A person cannot change their own roles, except to leave, and cannot manage anyone who holds more than they do.

## Separation of duties

| Kind      | Example                                             | Where                                                                     |
| --------- | --------------------------------------------------- | ------------------------------------------------------------------------- |
| By record | The person who submits an invoice cannot approve it | Restriction on the action: `record.submittedBy` is not the current member |
| By role   | Nobody holds both "create vendor" and "pay vendor"  | Declared conflict, checked when roles are assigned                        |
| By count  | Two different people must approve                   | Approval plugin                                                           |

These rules apply only to actions that declare them. Otherwise, a person may approve a request made by their own agent.

The record rule compares **people**, not tokens. A member's token, agent or delegated session counts as that member. So a person cannot meet a second-person rule through an agent.

A role conflict looks at the combined result of direct roles and groups. When a directory change causes one, both roles stay but conflicting actions are refused and reported.

## Access reviews

Reviews are a plugin. The core provides what it needs:

- A list of who has what, through which role or group, given by whom and until when
- When each permission was last used, kept per day
- An action to confirm or remove an assignment

The plugin adds campaigns, reminders and evidence files. By default, unanswered items expire only for guests and support accounts. Expiry for others is a choice.

## Explain and simulate

`access explain` uses the real evaluator with tracing on, not a second implementation. [S-042.3](../../specs/S-042-hand-out-and-explain-access.md) decides who sees what.

| Caller                       | Sees                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------- |
| Anyone, about themselves     | Allowed or not, the action and a general reason                                       |
| A holder of `access.explain` | Roles, grants, conditions and restrictions, only for members and records they can see |

`access simulate` is planned. It compares a proposed change with the current rules before it is saved. It takes a sample of members, record types and actions, and lists what would open or close. It also runs in CI, where a pull request that widens a default role must be approved. Simulation never runs effects.

## Limits for plugins

| Extension           | Limit                                                                                                             |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Principal attribute | A condition on the related record, read in the same statement ([RFC 22](../../rfcs/0022-access-rules.md) rule 33) |
| Restriction         | Must compile to SQL, or be marked as custom code                                                                  |
| Custom code         | 100 ms per page. A timeout means refused                                                                          |
| Grant source        | Must provide SQL, in-memory and explain versions                                                                  |
| Decisions           | Cannot be listened to one by one, replaced or cached by a plugin                                                  |

If the server cannot read an attribute, the whole request fails (RFC 22 rule 34). When a plugin is removed, its grants stay visible but inactive.

## Depends on

- AUT-01, AUT-03: grants, restrictions and the ceiling for personal tokens and agents.
- IDN-11, IDN-12: service accounts and delegation.
- BEH-03, BEH-07: jobs carry their principal, and approvals happen in our own interface.
- FND-04: reviews and approvals are plugins.
- TRU-02: audit records subject, actor and cause.

## Affects

- BEH-05: the rule engine needs a service account for each rule.
- Experience: role editor, preview and explanation screens.
- AIN-02: a person may approve their own agent’s request, unless the action demands a second person.
- Developer experience: CI shows access changes in pull requests.
