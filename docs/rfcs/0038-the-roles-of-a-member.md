# RFC 38: The roles of a member

Status: accepted

Stories: S-042.1 for roles that stand in code, S-042.2 (only a person hands out access), S-042.4 (a role that is taken away)

Decisions used: AUT-01, AUT-03, AUT-11, BEH-01, DEV-13, IDN-02, CON-16

Decisions added or changed: none

## Summary

RFC 22 says what a role may do. This one says who has which role: where that is kept, who may give and take a role, and how a request gets the rights of whoever asks.

Nobody can give more than they have. `owner` is the one role that every app has. It hands out access, and opens no record by itself.

## Example

Ben looks after the members of Acme. The app gives his role the right to do so:

```ts
export const admin = defineRole("admin", {
  grants: [
    allow("core.member.read"),
    allow("core.role.give"),
    allow("core.role.take"),
    allow("ticket.read"),
    allow("ticket.update", { fields: except("billingNotes") }),
  ],
});
```

He gives Ana the role `agent`, which reads the tickets of her teams. His own grant covers all tickets, so that works:

```
POST /w/acme/api/v1/core/role/give
{ "member": "0197f0c2-0000-7000-8000-00000000000a", "role": "agent" }
```

Then he tries `billing`, which can change `billingNotes`:

```
access.not_held  You cannot give the role "billing": it has more rights than you.
                 ticket.update: the field "billingNotes"
```

While an app is built, nobody has signed in yet. The first member comes from the command line:

```
$ fw member add --roles owner,admin
member:0197f0c2-0000-7000-8000-00000000000b
```

## Rules

### What is kept

1. `sys_member_role` has one row for each role of a member: the workspace, the member, the name of the role, who gave it, and when. It stands in the database of the workspace, so it is read in the same transaction as the records.
2. The name is that of a role in `access/` (RFC 22), or `owner`. `core.role.give` with any other name, also `public` and the role of a plugin, gives `input.invalid`. `core.role.take` takes any name that the member has, also one that is gone. _Changed by [RFC 71](./0071-forms-in-code.md) rules 33 to 38._
3. A row whose role is no longer in the app gives no right (RFC 22 rule 28). It stays, and counts again if the role comes back. The start reports the names of such roles, each once, with the number of members.
4. `sys_access` has one row for each workspace, with a number. Every change of roles raises it, first of all, and so holds its lock to the end. Two changes in one workspace therefore run one after another, also on two servers of a cluster.

### Who asks

5. `principalsOf` (RFC 23) reads the state of the member and their roles from the database, in the transaction or connection that it gets. It keeps nothing for a later call. So a role that was taken away is gone for the next request on every server, and for the next try of a running one (RFC 23 rule 28).
6. A member who is not `active` has no principal. Then the list is empty, and nothing is allowed (RFC 22 rule 28).
7. For `system`, it gives this role alone. For `token`, `agent` and `service`, it gives an empty list until their own designs are built.
8. `memberOf` (RFC 36 rule 22) gives the active member of a user in a workspace, or nothing. It reads the database of the workspace too.

### The owner

9. `owner` has `core.member.read`, `core.member.update` (RFC 50), `core.role.give`, `core.role.take` and `core.role.list`, without a condition. It also has the three rights of RFC 39 rule 30, for tokens, and those of RFC 66 rule 10, for invitations. It has no right to a record of the app. An owner who wants to read tickets gives themselves a role for that, and the history shows it. _Changed by [RFC 71](./0071-forms-in-code.md) rules 33 to 38._
10. A role in `access/` can have each of these rights as well.

### Giving and taking

11. `core.role.give` and `core.role.take` have the inputs `member`, an ID of `core.member`, and `role`. They are actions of the author `core`, and `low`: rules 12 and 13 protect them better than an approval, and a `risky` one could not run from the command line (RFC 23 rule 44). Neither has a target, so a grant for them has no condition: one with `where` or `check` gives `access.invalid_rule`.

    No code of an app or a plugin takes part in an action of the author `core`. A hook for one gives `action.invalid_hook` (RFC 23 rule 17). `calls` refuses its name like that of an action that does not exist (RFC 14), so `ctx.run` cannot run it either: `action.undeclared`. Otherwise a plugin could turn the role `agent` into `owner` while an owner gives it, or give one in their name when they press a button.
12. Only a member can run them who asks in person: the kind of the asker is `member`, and the `cause` is `request` or `command`. So a job or an import for this member cannot. Everybody else gets `access.person_only`, whatever their person may do. This is tested in step 2 of RFC 23 rule 7, before the right.
13. For giving, the person has to have proven within the last 10 minutes who they are. Otherwise it is `auth.step_up_required`, right after the test of the right. Taking needs no proof. Signing in is that proof ([RFC 66](./0066-inviting-people.md) rules 1 to 5). Until slice A of it is built, each request over an edge gives this error, and only the cause `command` passes.
14. Whoever is no owner cannot give a role to themselves or take one from themselves: `access.own_roles`.
15. Whoever is no owner can only give a role that they hold (rules 18 to 21), and only change a member all of whose roles they hold. Otherwise it is `access.not_held`. So nobody but an owner changes an owner. A role that is gone (rule 3) is held by nobody else either, because it could come back. The roles of both are read again after rule 4 has its lock, and these count. So if two owners take the role from each other at the same moment, one of them fails.
16. The last active owner cannot lose this role: `access.last_owner`. It is counted after rule 4 has its lock. So of two owners who give up the role at the same moment, one fails. Every later design in which a member can stop to be active asks the same function first.
17. Giving a role that the member has, or taking one that they do not have, succeeds and changes nothing. The output is `{ "changed": false }`. Rules 12 to 16 are tested all the same.

### Holding a role

18. A person holds a role if they have it themselves, or if they hold each of its grants. But a grant in which `isReadable()` stands turned around (rule 20) has to be held by rule 19 also if they have the role themselves. Only an owner holds `owner`, also if a role in `access/` has the same rights. _Changed by [RFC 71](./0071-forms-in-code.md) rules 33 to 38._
19. They hold a grant if a single grant of one of their roles
    - names the same right,
    - covers every field that it covers,
    - says `history: true` if that one says it, or has no condition (RFC 22 rule 48), and
    - has the same condition or a wider one, for `where` and for `check` each. If one of the two grants has no `check`, its `where` is compared in that place, because it is tested on the record after, too (RFC 22 rule 6).
20. A condition is wider if it is absent (for `check`, if `where` is absent too), or if each of its parts joined with "and" stands in the other condition too. The parts are compared by their plain form (RFC 21 rule 20), with `principal.member`, attributes and `isReadable()` as they were written. A part that the other one has in addition may use only fields that the person can read on every record, also in related collections. That is so if a grant for reading without a condition covers the field, and no restriction counts for reading that collection. If the right itself is for reading, and the field is one of the record itself, it is enough that the person can read the field on each record that they can read (`everywhere`, RFC 22 rule 35). Otherwise, who sees which ticket would tell them the value. `isReadable()` stands **turned around** if the number of `not` and `none` around it is odd. Such a condition opens more to somebody who can read less. So it is never held by comparison, also not by the same one, but only by a grant without a condition.
21. Everything else is not held, also where two of their grants together would cover it, or where only a longer proof could show it. The error names each grant that is missing, with its right and fields, and no condition.

### What is written down

22. Whoever becomes a member gets one entry of the kind `create`, with `version` 1 and all their roles in it. Each later change raises the `version` of the member, and is one entry in the history of this member (RFC 24): the action, who did it, and the field `core.roles` with the names that were added or removed (RFC 24 rule 39).
23. `history` shows these entries only to somebody with the right `core.role.list`, and to the member themselves. For everybody else they are missing, and nothing says so. The versions of the member then have a gap. That can have other reasons too, and tells neither the role nor that it was about roles.
24. The right `core.role.list` is for a question, as `core.state.read` is (RFC 30 rule 42), and not for an action that changes something. It has the optional input `member`, and gives the roles of one or of all members, 200 at a time, with who gave them and when. A member who is not active is in the list too. Without this right, a member can ask for themselves alone, also with a token. For another one, the answer is that for an ID that nobody has, and without `member` it is `access.denied`. An agent does not count as its member.

### The first member

25. `member add` makes a member with the roles of `--roles` and writes the ID in the form that `--as` takes (RFC 26 rule 36). It takes `--workspace` as `action run` does, and `--name` (RFC 50 rule 5). `--address` makes the person who signed up with this address a member. Without it, nobody signs in as this member. The address is compared as at signing in (RFC 45 rule 5). If nobody has proven it, the answer is `cli.invalid_value`, and nothing is written. That answer is the same whether a link was sent to the address, nobody ever asked for one, or the text is no address. No answer repeats the address. If the person is an active member already, they get those roles of `--roles` that they lack, and keep what they have, also their name. The answer is `added: false` with `given`, the roles that were added, and exit code 0, also if `given` is empty. So sending it twice does no harm. If they are suspended or were removed, nothing is written, and the answer is `data.conflict`, with exit code 1. This belongs together with `core.signUpRole` (RFC 45 rule 42): with it, whoever signs up in a new app is a member at once, and without this rule nobody could become its owner. So whoever builds one builds both. It needs no asker: `by` is then absent, and the history has the action `core.role.give` with the cause `command`. In production, rules 27 to 29 hold in addition.
26. `addMember` of RFC 35 gets the roles, and so do the kit for tests and the creation of a workspace with a first owner. Whoever signs up gets the one role of `core.signUpRole`, which is never `owner` (RFC 45 rules 42 to 50).
27. **In production, `member add` takes only a person: `--address` has to be there.** Without it, nobody could sign in as this member, so the answer is `cli.sign_in_required`, before the name, the roles or the workspace is looked at. With it, somebody who has an account becomes a member as in rule 25, also the first one and also with `owner`. The operator may do this without signing in: whoever has the password of the database could write the row anyway. All commands with `--as` stay closed there (RFC 26 rule 38).
28. **In production, somebody without an account gets the mail for signing up.** The command writes a link of the kind `sign-up` for the address (RFC 45 rules 7 to 9) and sends the mail `sign-up` (RFC 51 rule 8), also with `core.signUp` `false`. It waits until the mail is handed over, 30 seconds at most (RFC 51 rule 14). Nobody is a member yet, and neither the roles nor the workspace are kept. The answer is `cli.sign_up_first` with exit code 3: once this person has chosen a password, the same command makes them a member.
    - **It is the ordinary link:** it counts once, for 7 days. A closed sign-up closes only the address `/.auth/sign-up` (RFC 45 rule 4). `/.auth/finish` asks whether the link counts, and not how it was made. So whoever has none still cannot sign up.
    - **With `core.signUpRole`,** RFC 45 rule 44 holds for this link too: while sign-up is open, whoever opens it is a member with that role as soon as they have a password, as everybody is who signs up. The second run then adds the others. The words of the answer then name this role, so the operator knows what the mail gives. With a closed sign-up, the link gives an account and no role.
    - **The answer tells whether somebody has an account with this address,** which rule 25 hides. Here it is no secret: whoever runs this has the password of the database.
    - **The roles and the workspace are looked at before that,** so a wrong name sends no mail.
    - **The link stands in the mail alone,** and never in an answer, an error or a log. So whoever gets in has shown that the mailbox is theirs. With a link on the screen, a typing mistake would leave an account whose password somebody else could renew.
    - **Without a mail account,** or without a plugin for passwords (RFC 45 rule 2), the answer is `settings.not_set_up`, and nothing is written.
    - **The address of the app is looked at as at a start.** The link begins with `core.publicUrl`. If that is absent or does not begin with `https://`, the answer is `security.unsafe_start` with this setting (RFC 31 rule 7), and nothing is written and nothing is sent. A command is no start, and this one can come before the first. If the mail is not handed over, it is `mail.not_sent` with its reason (RFC 51 rule 20). Then the command can be sent again, and its new link takes the place of the old one.
    - **It does not count** as one of the mails of RFC 52 rule 13. Otherwise a stranger could use them up, and nobody could be let in for an hour.
    - A text that is no address gives `cli.invalid_value`. In development nothing changes: there an address without an account gives that too.
29. **If `owner` is the only role that the member has after the command, it says so:** an owner opens no record (rule 9). The answer has that in its words, and it is no error.

## Tables and types

On PostgreSQL. MariaDB has the types of RFC 17 rule 6, and the names of keys follow RFC 17 rule 18.

```sql
CREATE TABLE "sys_member_role" (
  "workspace_id" uuid                    NOT NULL,
  "member_id"    uuid                    NOT NULL,
  "role"         varchar(40) COLLATE "C" NOT NULL,
  "given_by"     uuid,                             -- absent: from the command line
  "given_at"     timestamptz(3)          NOT NULL,
  PRIMARY KEY ("workspace_id", "member_id", "role"),
  FOREIGN KEY ("workspace_id", "member_id") REFERENCES "sys_member" ("workspace_id", "id")
);
CREATE INDEX ON "sys_member_role" ("workspace_id", "role");
CREATE TABLE "sys_access" (
  "workspace_id" uuid   NOT NULL PRIMARY KEY,
  "version"      bigint NOT NULL
);
```

```ts
// access. `Access` gets:
missingFor(giver: readonly string[], role: string): readonly { readonly right: string; readonly fields?: readonly Ref[]; readonly history?: true }[] | undefined; // rules 18 to 21; empty: held; `undefined`: no such role

// data
export interface RoleStore {
  principalsOf(at: At, asker: Asker): Promise<readonly Principal[]>;
  memberOf(at: At, user: string): Promise<string | undefined>;
  change(save: Save, change: RoleChange): Promise<RoleChangeAnswer>; // rules 4 and 14 to 17
  mayLeave(save: Save, member: string): Promise<boolean>; // rule 16. Before the member is locked
}
export function listRolesWith(access: Pick<Access, "ruleOf">): ListRoles; // rule 24
export type ListRoles = (
  at: At,
  readers: readonly Principal[],
  of: { readonly asker: Asker; readonly member?: string; readonly after?: string },
) => Promise<RolePage>;
export interface RoleChange {
  readonly kind: "give" | "take";
  readonly member: string;
  readonly role: string;
  readonly by?: Asker; // absent for `member add` and for whoever signs up (RFC 45 rule 47)
}
export interface RolePage {
  readonly roles: readonly { readonly member: string; readonly role: string; readonly givenBy?: string; readonly givenAt: string }[];
  readonly next?: string;
}
export type RoleChangeAnswer =
  | { readonly ok: true; readonly changed: boolean }
  | {
      readonly ok: false;
      readonly code: "access.own_roles" | "access.not_held" | "access.last_owner";
      readonly missing?: readonly { readonly right: string; readonly fields?: readonly Ref[]; readonly history?: true }[];
    };
```

`Save` is the one that was begun for the action (RFC 24). `change` and `mayLeave` are called before its `end`, and nothing goes into the history if nothing changed.

`actions` runs the two like an action of the model (RFC 23 rule 49): it calls `change` itself, and no code of an app or a plugin can.

```
packages/core/access/src/holds.ts
packages/core/data/src/roles/   roles.ts  principals.ts  change.ts
packages/core/actions/src/core-actions.ts
```

## Errors

| Code                    | When    | What to do                                               |
| ----------------------- | ------- | -------------------------------------------------------- |
| `access.person_only`    | Rule 12 | A person has to do this. More rights do not help         |
| `auth.step_up_required` | Rule 13 | Prove again who you are                                  |
| `access.own_roles`      | Rule 14 | Ask somebody else who may give roles                     |
| `access.not_held`       | Rule 15 | Ask an owner. The error names what is missing            |
| `access.last_owner`     | Rule 16 | Make somebody else an owner first                        |
| `access.denied`         | RFC 23  | Ask for a role with `core.role.give` or `core.role.take` |
| `data.not_found`        | RFC 23  | The member is not there, or you may not read members     |
| `cli.sign_in_required`  | Rule 27 | Add `--address` with the address of the person           |
| `cli.sign_up_first`     | Rule 28 | Wait until they have signed up, then run the same again  |
| `settings.not_set_up`   | Rule 28 | Set the mail account (RFC 51 rule 1)                     |
| `security.unsafe_start` | Rule 28 | Set `core.publicUrl` to the address with `https://`      |
| `mail.not_sent`         | Rule 28 | By its reason. `mail test` shows whether it works again  |

If several apply, the first counts: `access.person_only`, `access.denied`, `auth.step_up_required`, `input.invalid`, `data.not_found`, `access.own_roles`, `access.not_held`, `access.last_owner`.

## Security and tenancy

- **Nobody becomes more powerful than an owner made them:** rules 14, 15 and 18 to 21. What cannot be shown is refused.
- **An owner is no way around the rules of the app:** the role opens no record. Restrictions hold for owners too.
- **Workspaces:** each row has the workspace in its key, and a role counts only in the workspace where it was given.
- **Two at the same time:** rule 4. Without it, two owners who leave at the same moment would each still see the other one.
- **A change while a request runs:** what was checked in the transaction before the role was taken away counts as made before (S-042.4).
- **A repeat** changes nothing (rule 17).
- **The first person in production** is named by the operator, with a command on the server. A stranger who opens a new app first finds no way to become its owner. A wrong address gives a stranger an account, and only while sign-up is open also the role of `core.signUpRole`, which they could have taken themselves. All other roles come with the second command, so the operator looks at the address once more before that. The mail names no company and no role.
- **It takes away** a role, with `core.role.take`. S-074.4 wants a note of that outside the database: the IDs of the workspace and the member, the name of the role, and the time. The design of S-074 says how. Until then, a backup that is put back gives the role again, and the page for operators says so.
- **The same grant can open other records.** "Tickets of my teams", given to somebody in Blue, opens tickets of Blue, also if the giver cannot read them. The guide says so.
- **The error of rule 21** names rights and fields of the app. Whoever may give roles sees these names anyway. Together with `changed` of rule 17 it also tells them something about the roles of this member. That is accepted: without it, nobody would know why they were refused.

## What we did not choose, and why

| Alternative                                       | Why not                                                                                                                                                          |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A list of roles in `sys_member`                   | One table less. But "who has this role" would read every member, and two changes at once would overwrite each other                                              |
| `owner` may do everything                         | Easier on the first day. But a new collection would be open to somebody whom nobody asked, and the most powerful account would be the one that is used every day |
| Keeping roles in memory, with a number to compare | It saves one short statement for each request. AUT-10 plans it. It can come later without a change of these rules, once it was measured                          |
| Joining several grants to show that one is held   | More can be given. But the condition of one could go with the fields of another, which RFC 22 rule 30 excludes                                                   |
| Locking the rows of all owners in place of rule 4 | No table. But on a cluster with several writers, two changes of different rows do not meet                                                                       |

## How to test it

| Rules    | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 8   | A role given in Acme gives nothing in Birch. A member with a role that is gone. Taken away between two requests, and between two tries of one. A removed member. A token and an agent get nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 9, 10    | An owner without another role reads no ticket. After giving themselves one, they do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 11 to 17 | Each line of the table of errors, and each pair of neighbors at once: the first one is the answer. Two owners give up the role at the same moment, 100 times: always one owner is left. The same when each takes it from the other. A job for a member. A before hook, an inside hook, `calls` and `ctx.run` for each of the two, from the app and from a plugin. A role that is gone is taken, and not given                                                                                                                                                                                                                                                                                                                                                             |
| 18 to 21 | One table without a database: the same grant; one more part with "and"; one more with "or"; a part with a field that the giver may not read, also over a relation; a field more; two grants that only together cover it; `owner`, for a role with each right that it has (rule 9, and RFC 39 rule 30); `isReadable()` and an attribute; a condition about a field that the giver reads only on some records; no `check` against one that has it, and the other way round; `isReadable()` in a `not` and in a `none`, by comparison and for a person who has the role; in a `not` inside a `none`, which is not turned around                                                                                                                                              |
| 18 to 21 | Generated, with random roles and records: whoever gets only a role that somebody holds reads and changes nothing that the giver could not, if both have the same teams                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 22 to 24 | The entry has both names. Somebody who may read every history and has no `core.role.list` does not see the entry, and nothing in the answer names it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 25, 26   | `member add`, and then `action run --as` with the ID that it printed. With production: refused, and nothing is written. For somebody who signed up and has the role of `core.signUpRole`: `--roles owner` twice, then a suspended one                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 27 to 29 | In production, with a small mail server: without `--address`, and with a wrong role: refused, and no mail. A person without an account: the mail arrives, there is no member, and the same command after signing up makes them one, with `core.signUp` `false` too. The marked link is in no answer and no log. Without a mail account, and with a server that is away: no member, and no row for the first. After five mails of a stranger to this address: the mail still goes. `core.publicUrl` absent, and with `http://`: refused, no mail and no row. With `core.signUpRole`, before the second command: this role alone while sign-up is open, and no member while it is closed. With `workspaces` `many`: a member of the company that was named, and of no other |

**Not tried yet:** all of it. Rule 4 on a cluster with several writers belongs to the trial of AUT-10.

## Left out

- Roles that a workspace makes itself, `access.too_many_rules`, `access.open_attribute`, and asking why (S-042.3): with a design of their own.
- Tokens and accounts for services (the next RFC), and agents.
- Suspending and removing members. Inviting them is RFC 66. Until that is built, an owner in production lets nobody in by themselves: that takes the operator, or `core.signUpRole` in an app with one company.
- The first person of an app without a mail account (S-059.1): a link that the command shows once, and how their address is proven later.
- An end date for a role, and roles for one record alone.

## Changes to other RFCs

They come with a small change of their own, after this one is accepted.

- RFC 14: the author `core`, whose actions have a collection named `core.<word>`.
- RFC 22 rule 2: what `owner` means. `Access` gets `missingFor`.
- RFC 14 and 23: rule 11 here, for hooks, `calls` and `ctx.run`.
- RFC 23: `access.person_only` and `auth.step_up_required` in step 2.
- RFC 25 rule 29: rule 23 here.
- RFC 26: the command `member add`.
- RFC 33 and 35: `addMember` gets the roles. The automatic tests of RFC 33 leave out the author `core`: the framework tests these actions itself.

## Changes

- 2026-12-23, by RFC 50, rules 9 and 25: the name of a member.
- 2026-12-24, rule 20: when a person can read a field on every record. `everywhere` means only those that they can read, so a condition could have told them the value of a hidden one.
- 2026-12-24, rule 24: `access.denied`, members who are not active, tokens and agents. The interface as it is built.
- 2026-12-24, rule 25: `--address`. Without it, `member add` made only members with whom nobody signs in.
- 2026-12-24, rule 25: what the answer for a member is.
- 2026-12-24, by S-089, rule 26: the role of whoever signs up.
- 2026-12-24, rule 25: an active member gets the roles that they lack. With `core.signUpRole`, everybody is a member after signing up, and the command that a new app prints would have done nothing.
- 2026-12-26, rules 25 and 27 to 29: the first person of a company in production. Until now `member add` was closed there, so nobody could have become an owner.
- 2026-12-26, by RFC 66, rule 13: what the fresh proof is. Inviting is no longer left out.
- 2026-12-26, by RFC 66, rules 9 and 28: three rights for invitations. With a closed sign-up, the link of the operator gives no role.
- 2026-12-26, by RFC 22 rule 48, rule 19: whoever cannot read the history of a record cannot give a role that can.
- 2026-12-26, rule 21: `history: true` in what is missing, if somebody lacks what the records were before. Without it, the error named a right and fields that they have.
