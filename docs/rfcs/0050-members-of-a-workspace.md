# RFC 50: The members of a workspace

Status: accepted

Stories: none of its own. An app that assigns a record to a person needs this. The addresses follow S-043

Decisions used: IDN-02, CON-16, CON-17 (Agreed); TRU-07 (Recommended)

Decisions added or changed: none

## Summary

A member has a name, and an app can list its members over REST. `core.member` becomes a collection like any other to read, with one field. Only one action changes it.

## Example

The operator makes Ana a member. The app lets each agent see the members, and change their own name:

```
$ fw member add --name "Ana Silva" --roles agent
member:0197f0c2-0000-7000-8000-00000000000a
```

```ts
export const agent = defineRole("agent", {
  grants: [
    allow("core.member.read"),
    allow("core.member.update", { where: ({ record, principal }) => record.id.eq(principal.member) }),
    allow("ticket.update", { fields: ["assignee"] }),
  ],
});
```

A page offers whom to assign a ticket to:

```
GET /w/acme/api/v1/core/members?select=name&sort=name
200  { "records": [{ "id": "0197f0c2-…00a", "version": 1, "name": "Ana Silva" },
                   { "id": "0197f0c2-…00b", "version": 3, "name": "Tom Berg" }], "more": false }

PATCH /w/acme/api/v1/tickets/0197f0c2-…005     If-Match: "7"     { "assignee": "0197f0c2-…00b" }
```

Ana marries:

```
PATCH /w/acme/api/v1/core/members/0197f0c2-…00a     If-Match: "1"     { "name": "Ana Berg" }
```

The same for Tom gives `data.not_found` or `access.denied`, as for a ticket that she may not change.

## Rules

### The name

1. `core.member` has one field, `name`: a `string` of at most 512 characters, `personal`, not `required` and not `unique`. Two people may have the same name.
2. It belongs to the member and not to the user. So a person can have another name in each workspace, and no workspace learns a name from another one.
3. `core` of the model (RFC 13 rule 69) has `core.member` in the form of a `Collection`: the plural `members`, `mode` `normal`, `extendable` `false`, the field `name` with the ID `fld_name` as its only one, and as `title`.
4. The column is `name` in `sys_member`, and may be empty. `sys_member` gets a table of folded forms by RFC 28 rules 4 to 8. So a list can be sorted by the name, and searched without regard to case and accents. The number of the form stays 1 until the first release (RFC 42 rule 2). So a database from before this is made anew, and only the hash in the test of RFC 42 rule 3 changes.
5. `addMember` (RFC 35 rule 32) takes an optional `name`, and so do `member add`, as `--name`, and `member` of the kit for tests. In the same transaction as the row in `sys_member`, it writes the one with the folded name, which is empty there for a member without a name (RFC 28 rule 14). The function of `database` that adds a member does both, so neither can be forgotten. For a user who is a member already, it changes nothing. A name that breaks rule 1 is refused before anything is written: `cli.invalid_value` from the command, `input.invalid` from the two functions.
6. A member without a name has `null` there. Nothing is put in its place, least of all the address.

### Who may see it

7. The right is `core.member.read`, with `where` and `fields` as for each collection. Reading, lists, totals, related records and history follow the rules for each collection.
8. **(S)** The user, the kind and the state of a member are no fields. No answer, error, condition or description has them, and asking for one by its name is the same as asking for a name that nobody has. The address stands with the user, and nothing here reads it.
9. A plugin reads the name only with a yes of the app for `core.member.read` (RFC 22 rule 19).

### Who may change it

10. `core.member.update` is an action of the author `core`. It has the form of `update` for a collection (RFC 14 rule 13): the inputs `id` and `name`, the output `id` and `version`, it takes a version, and it is `low`.
11. It runs like the `update` of a collection, with the same rights, lock, history and errors. A grant for it can have `where`, `check` and `fields`, unlike one for `core.role.give`. So an app says with one line that people may change their own name.
12. `owner` has it without a condition. Nobody else has it until a role says so. _Changed by [RFC 71](./0071-forms-in-code.md) rule 33._
13. There is no `create`, `delete` or `restore`. `ctx.data("core.member")` still only reads (RFC 24 rule 42), and no hook, `calls` or `ctx.run` reaches the action (RFC 38 rule 11).

### Over REST

14. The members have the address `/core/members`, by the rule for the collection of a plugin with the key `core`. There are:

    | Method and address                                          | What                 |
    | ----------------------------------------------------------- | -------------------- |
    | `GET /core/members`                                         | A simple question    |
    | `QUERY /core/members`, `POST /core/members/.query`          | Any question         |
    | `QUERY /core/members/.totals`, `POST /core/members/.totals` | Totals               |
    | `GET /core/members/{id}`                                    | One member           |
    | `PATCH /core/members/{id}`                                  | `core.member.update` |
    | `PATCH /core/members/{id}/.try`                             | A dry run of it      |

15. All rules of RFC 37 for a collection hold: the description, `off`, `api.json` and what breaks other programs. `off` can name `core.member.read` and `core.member.update`.
16. The name is personal, so `filter[name]` gives `request.invalid` (RFC 37 rule 21). A field to search in, such as "type a name", asks with `.query` and `icontains`. It needs no other comparison beside it (RFC 27 rule 41): "mul" has to find Tom Müller, and a list of members is mostly short. In an app where every customer is a member it is not, and there the 5 seconds of RFC 27 rule 42 are the limit.
17. No other collection of the core has an address.

## Tables and types

`sys_member` gets one column, after `state`:

```sql
"name" varchar(512) COLLATE "C"
```

```ts
// schema: `core` of the model
export interface CoreCollection extends Collection {
  readonly owner: "core";
}

// control-plane
export function addMember(
  database: Database,
  workspaceId: string,
  member: {
    readonly roles: readonly string[];
    readonly known: readonly string[]; // the names from `access/`
    readonly user?: string;
    readonly name?: string;
  },
): Promise<{ readonly id: string; readonly state: "active" | "suspended" | "removed" }>;
```

In the types of an app (RFC 46), `record` of `core.member` has `name: string | null` and what every record has. `create`, `update` and `numbers` stay `never`.

## Errors

No new code. Those of a collection hold: `access.denied`, `data.not_found`, `data.version_conflict`, `input.invalid`.

## Security and tenancy

- **A name is no proof.** Whoever may change their own name can call themselves "Ana Silva" too. Rights go by the ID, and the history of a member shows each name. An app in which that matters gives the right to nobody but those who look after the members.
- **Who may see whom:** `core.member.read` without a condition shows every member of the workspace. An app whose customers sign in as members gives them a condition, or not this right.
- **Workspaces:** members stand in the database of their workspace, and each statement names it. An ID of another workspace is one that nobody has.
- **Two at once:** a change of roles and one of the name both raise the version of the member. The second one with an older version gets `data.version_conflict`, and can try again. It may see from this that something changed, and not what (RFC 38 rule 23).

## What we did not choose, and why

| Option                                         | Why not                                                                                                   |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| The name with the user, once for all           | Every workspace would learn it, and a workspace could not change it. Records point to a member (IDN-02)   |
| A right for everybody to change their own name | An app in which names are given by the office could not take it away. One line in a role says it          |
| A collection of the app for people             | Each app would build it again, and a plugin could not show who did something                              |
| A picture, first and last name, a language     | Not needed to choose a person. A picture waits for files. An app can keep more in a collection of its own |
| The state in the list                          | Nothing removes a member yet                                                                              |

## Not decided here

- Where the name comes from when somebody accepts an invitation (S-059).
- How a list leaves out members who were removed. It comes with removing them. Until then nobody is.
- A name that comes from the sign-in of a company, and erasing the name of a person (TRU-07).

## Changes to other RFCs

RFC 13 rule 69, RFC 14 rule 13, RFC 17 rule 1, RFC 26 (`member add`), RFC 28 rule 11, RFC 33 rule 14, RFC 35 rule 32, RFC 37 rule 5, RFC 38 rules 9 and 25, and RFC 46 rule 21 say it with this one.

## How to test it

| Rules    | Test                                                                                                                                                                                                                                                                                                         |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1 to 6   | Both databases. A name of 512 characters and one of 513. Two members called "Tom". One without a name in a sorted list. `Müller`, made with `addMember` and never changed, is found with `muller`. A member without a name has a row for the folded name too. The same user with two names in two workspaces |
| 7 to 9   | **(S)** Without the right, with a condition, and with a grant that names no field. `user_id`, `userId`, `kind`, `state` and `address` in `select`, `sort`, a condition and a group: as for a name that nobody has                                                                                            |
| 10 to 13 | **(S)** Ana changes her own name, and not that of Tom. An owner changes both. The history has the old and the new name. A role is given between reading and changing: a conflict. A hook on the action: refused                                                                                              |
| 14 to 17 | Each address of the table, and each other method there. `off` with both names. The description has both. `filter[name]`: refused. **(S)** A member of another workspace: `data.not_found`                                                                                                                    |

## Changes

- 2026-12-24, by S-089: `addMember` gives the state too (RFC 35 rule 32).
- 2026-12-24, rule 16: `icontains` alone. RFC 27 rule 41 refused it.
