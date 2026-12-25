# Roles and rules

Authorization is role-based, and any grant can carry conditions and field limits. The engine is part of the core. Plugins extend what it can express, but cannot replace or skip it.

## Model

| Concept     | Meaning                                                                  | Defined in                                 |
| ----------- | ------------------------------------------------------------------------ | ------------------------------------------ |
| Permission  | A named operation, such as `ticket.update`                               | Code, derived from actions and collections |
| Grant       | A permission with optional conditions and fields                         | Part of a role                             |
| Role        | A named set of grants                                                    | Code or workspace data                     |
| Assignment  | A role given to a member, group or agent, with optional scope and expiry | Workspace data                             |
| Restriction | A rule that can only remove access                                       | Code, plugin or workspace data             |

```ts
export const supportAgent = defineRole("support-agent", {
  grants: [
    allow("ticket.read", { where: ({ record, principal }) => record.team.in(principal.teams) }),
    allow("ticket.update", {
      where: ({ record, principal }) => record.team.in(principal.teams),
      fields: except("billingNotes"),
    }),
  ],
});
```

The `where` callback builds a condition tree. It is not arbitrary code, so the same condition can run as SQL, run in memory, be stored as JSON and be edited in the admin.

## How a decision is made

1. Access starts as denied.
2. Matching grants from all roles are combined, so any one of them can allow the operation.
3. Every restriction must also pass. No grant can override one.
4. For personal tokens and agents, the result is limited to what their person can do and what the scopes allow. A service account belongs to the workspace and uses its own roles.

## Where access is enforced

1. The workspace comes from the hostname or token. A request body can never select it.
2. The `data` package requires a workspace context. Code that runs for one workspace has no way to reach another ([S-024.1](../../specs/S-024-keep-workspaces-apart.md)).
3. Policies belong to the record type and apply on every query path, including relations and counts.
4. Internal calls enforce access by default. An action or plugin that uses the rights of a system role has to declare it ([S-022](../../specs/S-022-define-actions.md), [S-025.3](../../specs/S-025-one-rule-for-every-way-to-a-record.md)).
5. PostgreSQL adds row-level security for workspaces, using a database role that cannot bypass it.
6. Cache keys, sessions, jobs, file paths, logs and agent tokens all carry the workspace.

A leak test tries every collection, relation and action across two workspaces ([S-024.2](../../specs/S-024-keep-workspaces-apart.md)). Every plugin must pass it.

## Rules that prevent leaks

- **Fields are decided per record.** If one grant exposes a field on some records, it stays hidden on the rest.
- **Hidden fields cannot be probed.** Filtering or sorting by a field is refused unless the user can read it on every record of that type.
- **Updates are checked twice,** against the record before and after the change. A user cannot move a record somewhere they have no access to.
- **Unreadable records look missing.** The API returns 404, not 403.
- **Missing values fail closed.** A rule never passes on an empty value, even when negated, unless it asks for emptiness.
- **Role editors cannot escalate.** A person can only give out grants they hold themselves, with the same or stricter conditions ([S-042.1](../../specs/S-042-hand-out-and-explain-access.md)).

## Who defines roles

Developers define permissions and default roles in Git, in the code of the app, usually in the folder access/ (DEV-13). Workspace admins can create custom roles from the available permissions, stored as workspace data. A default role can be locked or offered as a copyable template.

A role made in a workspace does not cover a field that a later release adds, until somebody says yes to it (S-042.1).

Planned: an assignment can be scoped to a record such as a project or team, which avoids creating one role per project. The admin offers named conditions by default, and puts the full condition builder behind an advanced setting.

Every workspace starts with Owner, Admin, Member and Viewer. The last owner cannot be removed. A custom role that names a removed permission keeps working, but that grant has no effect and is reported.

## Plugin extension points

| A plugin can add     | Example                                |
| -------------------- | -------------------------------------- |
| Permissions          | `invoice.approve`                      |
| Role templates       | A `billing-manager` role               |
| Principal attributes | The member’s region or on-call status  |
| Named conditions     | `isAssignedToMyTeam`                   |
| Restrictions         | No publishing during a content freeze  |
| Grant sources        | Per-record sharing or a team hierarchy |

Named conditions and grant sources must compile to SQL on both engines. Each also needs an in-memory version. The contract suite generates random records and fails if the two disagree.

Per-record sharing ships as a first-party plugin, so applications that do not use it avoid its extra join. External policy services can add restrictions to single operations, but cannot grant access or filter lists.

## Building with it

- Defining an action creates its permission automatically. That permission covers the writes the action declares (BEH-19).
- So every action has a permission. Access without signing in is a grant of the role `public`.
- `access explain` shows which grant or restriction decided a result, and why.
- The API reports allowed actions and fields, so clients can hide what a user cannot do.
- Test helpers assert access for a role in one line.

Role changes and denied high-risk actions go to the audit log.
