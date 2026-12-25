# RFC 4: Access rules

**Status:** Accepted on December 22, 2026. **Builds on:** AUT-01, AUT-02, AUT-06, DAT-21. **Needs:** [RFC 1](./0001-schema-files.md) and [3](./0003-actions.md).

[RFC 22](./0022-access-rules.md) has the exact rules. Where the two differ, RFC 22 counts.

Roles are written once and compiled into every query. A record that someone may not see never leaves the database.

## A role

Default roles live in Git. Administrators can add their own in the workspace. This is `access/roles.ts`:

```
import { allow, defineAttribute, defineRestriction, defineRole, except, related } from "@scope/sdk";

// The teams that the current member belongs to. A seat is one member in one team.
export const teams = defineAttribute("teams", {
  from: "team",
  where: ({ record, principal }) => related(record, "seat.team").some((seat) => seat.member.eq(principal.member)),
});

export const agent = defineRole("agent", {
  grants: [
    allow("ticket.read", { where: ({ record, principal }) => record.team.in(principal.teams) }),
    allow("ticket.update", {
      where: ({ record, principal }) => record.team.in(principal.teams),
      fields: except("requester"),
    }),
    allow("ticket.reply", { where: ({ record, principal }) => record.team.in(principal.teams) }),
    allow("ticket.wait", { where: ({ record, principal }) => record.team.in(principal.teams) }),
    allow("ticket.close", { where: ({ record, principal }) => record.team.in(principal.teams) }),
    allow("message.read", { where: ({ record, principal }) => record.ticket.team.in(principal.teams) }),
    allow("customer.read"),
  ],
});

// Applies to everyone, whatever their roles: a high-priority ticket needs an assignee.
export const needsAssignee = defineRestriction("ticket.close", {
  must: ({ record }) => record.priority.ne("high").or(record.assignee.isSet()),
  message: "Assign this ticket before closing it",
});
```

All roles, restrictions and attributes are code of the app, usually in `access/`.

The `where` part looks like code but only builds a condition. The same condition runs in SQL, runs in memory and can be stored as JSON.

## How a decision is made

1. Nothing is allowed at the start.
2. Any matching grant can allow the action.
3. Every restriction must pass. No grant can override one.
4. An agent or token can never do more than its person.
5. An update is tested on the record before the change and after it.

A person who may not see a record gets 404. A person who may see it, but not do this, gets 403.

## What it compiles to

Ana is in one team. When she lists tickets, this is the condition that is added:

```
WHERE ticket.workspace_id = $1
  AND ticket.team_id IS NOT NULL
  AND EXISTS (                       -- Ana has a seat in this team
    SELECT 1 FROM seat s
    WHERE s.workspace_id = ticket.workspace_id AND s.team_id = ticket.team_id AND s.member_id = $2)
```

This is shortened. The teams are read in the same statement as the tickets, so nothing is loaded before. `IS NOT NULL` was added by the compiler. A missing value never passes an access rule, even in a negated one such as "team is not Blue".

Messages have no team of their own, so the rule follows the relation:

```
WHERE message.workspace_id = $1
  AND EXISTS (
    SELECT 1 FROM ticket t
    WHERE t.workspace_id = message.workspace_id AND t.id = message.ticket_id
      AND t.team_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM seat s
        WHERE s.workspace_id = t.workspace_id AND s.team_id = t.team_id AND s.member_id = $2))
```

## A leak we made while writing this

The first version of the role said `allow("message.read")` with no condition. Agents could not open another team's ticket, but they could list every message in the workspace, including internal notes.

The framework did what it was told. It is still an easy mistake, so the build warns (AUT-17): "`agent` can read every `message`, but only some of its `ticket`". The same check applies to any collection with a required relation to a restricted one.

## Whose permissions does a hook use?

The person who closes a ticket has no permission on surveys, yet the plugin must create one.

| Code                               | Runs with the permissions of                          |
| ---------------------------------- | ----------------------------------------------------- |
| An action                          | The person, plus what the action declares in `writes` |
| A nested action                    | The person, checked again                             |
| An app hook                        | The same as the action it belongs to                  |
| A plugin hook, subscription or job | The plugin's own system role, from its manifest       |

The last row is FND-20. The role is shown at install time. History records both: the person as the cause, and the plugin as the writer.

## Who may answer a survey?

A customer is not a member. The email carries a share link, as described on the identity pages. It is tied to one survey and one action, and here it lasts 30 days. The link allows a call to `csat.survey.submit`, which then runs as `csat.system`.

## Rejected

- **Loading records and filtering afterward.** Slow, and counts and pages would be wrong.
- **Rules as free code.** They could not run in SQL or be explained.
- **Letting plugins act as the person.** Every role would need permissions for every plugin's internals.

## Open

- How is "why can't I see this?" explained to an administrator without revealing the record?
