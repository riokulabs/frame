# RFC 66: Inviting people, and a fresh proof of who asks

Status: accepted

Stories: S-059.2 to S-059.5, S-042.1 and S-061 (the fresh proof), S-055.3 (a token in a test)

Decisions used: IDN-01, IDN-02, AUT-01, AUT-03, BEH-01, BEH-02, DAT-07, CON-16 (Agreed); IDN-04, TRU-12 (Recommended)

## Summary

An owner invites somebody by their address, and nobody has to call the operator. Whoever gives rights has to have signed in within the last 10 minutes. That is the whole proof: there is no second password and no new page. A test of an app can now make a token too.

## Example

Ben is an owner of Acme. His page sends:

```
POST /api/v1/core/invitation/create
{ "address": "ana@example.com", "roles": ["agent"] }

401 auth.step_up_required   Prove again who you are, and send it again.
```

He signed in this morning, so somebody else may sit at his browser by now. The page asks for his password, sends it to `/.auth/sign-in` as at every sign-in, and sends the invitation again. Now it is saved. Ana gets a mail: "Ben Ito invites you to Acme."

The page behind her link asks `/.auth/link` what it is for, and shows it:

```
{ "for": "invitation", "address": "ana@example.com", "workspace": "acme", "by": "Ben Ito", "account": false }
```

`account` is `false`, so the page asks her for a new password and sends it to `/.auth/finish`. With `true`, it asks for the one that she has, and sends it to `/.auth/sign-in`. Then, in both cases, it sends the link to `/.auth/accept`, and she is a member with the role `agent`.

The developer of the app writes the page, and nothing else. In a test they make a token like this:

```ts
const { member, stranger } = await app.workspace();
const ana = await member({ roles: ["owner", "accountant"] });
const { secret } = await ana.run("core.token.create", { name: "shop", scope: "read" });
const answer = await stranger.get("/invoices", { headers: { authorization: `Bearer ${secret}` } });
```

NestJS has neither. There, one writes the table, the mail, the link and the check of the roles oneself, and a guard for "signed in lately".

## In which order it is built

|     | Slice                                             | Rules                                     | Until then                                                                         |
| --- | ------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------- |
| A   | The fresh proof, in a running app and in the kit  | 1 to 6                                    | Only the command line gives roles and makes tokens, and no test can do either      |
| B   | Inviting, the list, taking back, and the mail     | 7 to 23                                   | The three actions are not there. It needs the mail of RFC 51 and its account       |
| C   | Looking at the link, a new account, and accepting | 24 to 32, and RFC 45 rule 44 as it is now | B and C come out in the same release: a mail whose link leads nowhere helps nobody |

## Rules

### The fresh proof

1. **A sign-in that was made within the last 10 minutes is the proof** that RFC 38 rule 13 and RFC 39 rule 29 ask for. One that was made through a service is none (RFC 70 rule 35). The database compares `made_at` with its own time, in the statement that reads the sign-in anyway (RFC 45 rule 27). `whoAsks` then gives `proven`, `true` or `false`, beside the user.
2. **Whoever needs a new proof signs in again,** at `/.auth/sign-in`, also while they are signed in. There is no address for the proof alone. All that holds for signing in holds here: the limits of RFC 52, and that the older sign-in of this browser ends (RFC 45 rule 20). A sign-in by `/.auth/finish` is one too.
3. **The proof belongs to the request and not to the asker.** It is in no job, no mark of a page, no history and no repeat key, and no code of an app or a plugin gets it. A request without `proven` counts as not proven.
4. A token, an agent and a job never have it. They get `access.person_only` before it is asked for.
5. A request that failed with `auth.step_up_required` left nothing behind. The same one works after signing in, also with the same repeat key.
6. **In the kit for tests, a member has always just signed in,** for `run` and for calls of an address. So a test gives roles and makes tokens as a person does. Tokens of a test end by the clock of the database (RFC 33 rule 11). A `stranger` who sends such a token is looked at as in a running app.

### Inviting

7. `core.invitation.create` has the inputs `address` and `roles`, 1 to 20 names without a repeat. An address has to fit RFC 45 rule 6. It is made small as in rule 5 there before anything else is done with it, so it is saved, compared, counted and shown in that form alone. Anything else is `input.invalid`. It gives `id` and `endsAt`. Nothing in the answer says whether this person has an account, and the link is not in it.
8. `core.invitation.stop` has the input `invitation` and takes one back. For one that is not open any more, it succeeds and changes nothing. An ID that this workspace does not have gives `data.not_found`.
9. `core.invitation.list` is a question, as `core.role.list` is (RFC 38 rule 24): it writes nothing, and takes no repeat key. It has the inputs `open`, by default `true`, and `after`, an ID. It gives 200 at a time, the newest first: the ID, the address, the roles, who invited and when, when it ends, how the mail stands (rule 21), and who took it back or accepted it, and when. With `open: false` it gives all of them.
10. The first two are actions of the author `core`, `low` and without a target, like those of RFC 38 rule 11. Each of the three needs the right of its name. `owner` has all three. They have the addresses `/core/invitation/create`, `/stop` and `/list` of RFC 37.
11. For all three, also for the list, RFC 38 rule 12 holds: only a member who asks in person, and everybody else gets `access.person_only` before the right is looked at. Only inviting needs the fresh proof. Taking back is never held up.
12. **Nobody invites with more than they hold.** Each role has to be known, or it is `input.invalid`. Whoever is no owner has to hold each of them (RFC 38 rules 18 to 21), or it is `access.not_held`.
13. If the address is that of a member of this workspace who is active or suspended, it is `access.already_member`. Who has this address is looked up before the transaction, because users can stand in another database. The member is read in it. That somebody has an account, and is no member here, changes nothing in the answer.
14. Without a mail account it is `settings.not_set_up` with `where`, and nothing is saved. In development none is needed. There the window shows the mail (RFC 51 rule 4).
15. A workspace can have 100 open invitations. It can send 200 within 24 hours, and 5 to one address within an hour, counted by the rows of rule 17, also if they were taken back. An older one to the same address (rule 18) is no longer open when they are counted. One more gives `limit.exceeded`.
16. If several errors apply, the first of these counts: `access.person_only`, `access.denied`, `auth.step_up_required`, `input.invalid`, `access.not_held`, `access.already_member`, `settings.not_set_up`, `limit.exceeded`.
17. An invitation is one row in `sys_invitation`, in the database of the workspace. It is open for 7 days by the time of the database, until it is accepted or taken back. The row stays, so it says who invited whom, with which roles, and what became of it.
18. The transaction first raises the number of RFC 38 rule 4. So two invitations, and one beside a change of roles, run one after another, and the roles of who asks are those of now. An open invitation to the same address is taken back in this transaction, so only the newest counts.

### The link and the mail

19. **The link is computed and stands nowhere.** It is the ID of the workspace, a dot, the ID of the invitation, a dot, and 32 bytes of HMAC-SHA-256 over the text `invitation`, a zero byte and both IDs. IDs and bytes are base64url. The key comes from `core.appKey` for the purpose `invitation`, as in RFC 27 rule 25. So a copy of the database opens no door, and every mail of one invitation has the same link. While the app has two keys, the newer one makes links and both are taken. Once the older one is gone, its links no longer count, and Ben invites again.
20. **The mail is a job of the framework,** `core.invitation.mail`, saved with the invitation. It has the ID of the invitation as its input, runs for the person who invited, and is tried for 48 hours (RFC 43 rule 34). If the invitation does not count any more (rule 24), it ends without a mail. So an app with a mail account always has a process that runs jobs.
21. The mail stands as `waiting`, `sent` or `refused`. `sent` means that the mail server took it. It is `refused` if that server says for good that it does not take this mail or this receiver (an answer from 500 on), and then the job ends, or if it was `waiting` for 48 hours. Every other reason of RFC 51 rule 20 is tried again, also a missing encryption.
22. The mail has the name of the company, who invites, for which address, until when, and the link. The company is the name of the workspace in an app with many, and that of the app otherwise. It goes over the account of the operator (RFC 51). There is no text of the person who invites.
23. **A name of a person cannot be a link.** Control characters and line breaks become spaces, and after 100 characters it is cut. If it then has an `@`, `://`, or one of the dots `.`, `。`, `．`, `｡` with two letters or digits right behind it, or there is none, the mail says "Somebody" in its place.

### Opening it and accepting

24. **An invitation counts** if its link has the right bytes, it is open, the workspace is active, whoever invited is an active member with the right `core.invitation.create`, and all its roles are known and held by them now. In every other case the answer is `auth.failed`, the same for each reason. The bytes are compared first, in constant time, so nobody reaches a database with a link that this app did not make.
25. `/.auth/link` gives `for`, which is `invitation`, `address`, `workspace`, `by` and `account` as in the example, and changes nothing. `by` is `null` for a member without a name.
26. `/.auth/finish` with such a link makes the user with this address and the password, and signs them in, as RFC 45 rule 16 does for signing up, also with `core.signUp` `false`. The invitation stays open. If the address has a user, it is `auth.failed`: nobody gets a new password by an invitation.
27. This makes nobody a member, also not by `core.signUpRole`: the roles of the invitation are the ones that count. With a closed sign-up, a later sign-in gives that role to nobody either (RFC 45 rule 44). With an open one it can, because everybody could take it without an invitation.
28. `/.auth/accept` takes `link`, with `POST`, under RFC 45 rules 22 and 23. Without a sign-in it is `auth.required`. If the user has another address than the invitation, it is `auth.failed`.
29. Accepting is one transaction in the workspace. It raises the number of RFC 38 rule 4, locks the invitation, looks at rule 24 again, and then:

    | The user here is                                                   | What happens                                                     |
    | ------------------------------------------------------------------ | ---------------------------------------------------------------- |
    | No member                                                          | A new member with these roles                                    |
    | Removed, and that before this invitation was made                  | The same member again, active, with these roles and no older one |
    | Active, and unchanged since they became a member after it was made | They get those of the roles that they lack                       |
    | Anything else, such as suspended, or removed after it was made     | `auth.failed`. The invitation stays open                         |

30. **An invitation never undoes what was decided after it.** So it has the version of the member that the user had when it was made, or none. Each change of roles or of the state raises that version (RFC 38 rule 22), and so do suspending and removing. "Removed" in rule 29 needs exactly this version, and "active" needs an invitation without one and a member with version 1. A new name raises it too, so it ends the invitation of somebody who is or was a member already. That is accepted: it is rare, and nobody gets in by it. Whoever does not fit is invited again, or gets the role from an owner.
31. The answer has `workspace`, its name, and `member`, the ID. If this user has accepted this invitation already and is active, the answer is the same again, and nothing changes. So a double click is no error, and of two people with the same link one becomes a member.
32. The history of the member has the action `core.role.give` with the new cause `invitation`, and whoever invited as the one who did it. If no role was added, there is no entry.

## Tables and types

```sql
CREATE TABLE "sys_invitation" (
  "workspace_id" uuid         NOT NULL,
  "id"           uuid         NOT NULL,
  "address"      varchar(254) NOT NULL,
  "roles"        jsonb        NOT NULL,
  "made_by"      uuid         NOT NULL, -- a member
  "made_at"      timestamptz(3) NOT NULL,
  "ends_at"      timestamptz(3) NOT NULL,
  "mail"         varchar(16)  NOT NULL, -- waiting, sent, refused
  "member_version" bigint,              -- of the member who was removed before, rule 30
  "ended"        varchar(16),           -- accepted, stopped, replaced
  "ended_by"     uuid,                  -- a member
  "ended_at"     timestamptz(3),
  PRIMARY KEY ("workspace_id", "id")
);
CREATE INDEX ON "sys_invitation" ("workspace_id", "address", "made_at");
CREATE INDEX ON "sys_invitation" ("workspace_id", "made_at");
```

MariaDB has the same with its types of RFC 17. No collection, question or `ctx.data` can name the table.

```ts
type Who = { readonly kind: "user"; readonly user: string; readonly proven: boolean } | OtherWho; // whoAsks
interface ActionRequest {
  readonly proven?: boolean; // rule 3. The cause "command" needs none
}
```

```
packages/core/database/src/accounts/sign-ins.ts      made within 10 minutes
packages/core/database/src/invitations/              the rows
packages/core/data/src/invitations/                  make, stop, list, accept
packages/core/actions/src/run/invitation-actions.ts
packages/core/control-plane/src/accounts/invitation-link.ts
packages/core/http/src/accounts/answer.ts            link, finish, accept
packages/core/runtime/src/invitations/               the key, the job
```

## Errors

| Code                    | When                 | What to do                                            |
| ----------------------- | -------------------- | ----------------------------------------------------- |
| `auth.step_up_required` | Rule 1               | Sign in again, then send the same again               |
| `access.person_only`    | Rule 11              | A person has to do this                               |
| `access.not_held`       | Rule 12              | Ask an owner                                          |
| `access.already_member` | Rule 13              | Give this member the role with `core.role.give`       |
| `settings.not_set_up`   | Rule 14              | Set the mail account (RFC 51 rule 1)                  |
| `limit.exceeded`        | Rule 15              | Wait, or take back what nobody accepts                |
| `auth.failed`           | Rules 24, 26, 28, 29 | Ask for a new invitation, or sign in with its address |
| `auth.required`         | Rule 28              | Sign in first                                         |

## Security and tenancy

- **Somebody at an open browser** cannot let anybody in after 10 minutes without the password, and has only the tries of RFC 52 for it. Within the 10 minutes they can. The stories accept that.
- **A stolen mail:** whoever reads the mailbox of somebody without an account can accept in their place. With an account they need its password too.
- **An old mail** brings nobody back who was removed after it, and gives no role again that was taken away after it: rule 30.
- **More rights by an invitation:** what Ben holds is looked at when he invites and when it is accepted. If he lost a right in between, the link opens nothing.
- **Workspaces:** the bytes of the link cover the ID of the workspace, and each row has it in its key. The list, the limits and `access.already_member` speak of the own one alone.
- **Who has an account:** Ben never learns it. Whoever holds the link does, for the address that it was sent to.
- **Crash halfway:** after `finish` and before `accept`, Ana has an account and no company. The same link then says `account: true`, and she goes on. After the mail and before the row is `sent`, a second mail goes out with the same link.
- **No secret in a row, job, log, history or answer:** the link is made in the process that sends the mail.
- **Addresses** stand in the list for whoever has its right, also after the end. Deleting them comes with the design of deleting what is known of a person.

## What we did not choose, and why

| Alternative                                   | Why not                                                                                                                                     |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| An address that only tests the password       | It would need its own limits, table and rules for the same thing. What it saves is that the address of the person is sent too               |
| A random link, with its hash in a table       | The job could not send it again after a failure without keeping it. And a stranger could make the app look into the database of any company |
| `finish` that also accepts                    | One call less. But users and members can stand in two databases, so it could end halfway, with one answer for two results                   |
| Members with the state "invited"              | Lists, conditions and relations would all have to leave them out                                                                            |
| A token from the kit, such as `ana.asToken()` | It would show a way that a running app does not have. Rule 6 needs nothing new to learn                                                     |

## How to test it

| Rules    | Test                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 5   | Both databases, over HTTP: a role given right after signing in, and with a sign-in moved back by 9 and by 11 minutes. The same repeat key after signing in again. A token. A mark of a page, before and after a new proof                                                                                                                                                                                         |
| 6        | The example of the token, with the clock of the test in 2020 and in 2090                                                                                                                                                                                                                                                                                                                                          |
| 7 to 18  | Each error, and each pair of neighbors of rule 16 at once. Two invitations to one address at the same moment. The 100th, the 200th and the 5th, and one more. Two companies: nothing of the other one shows                                                                                                                                                                                                       |
| 19 to 23 | A server that is away and comes back: one link. An answer 550 and one 450. A person called `evil.example`, one with a line break. The marked link in no row, log or answer                                                                                                                                                                                                                                        |
| 24       | (S) Each reason alone: a changed byte, the ID of another company, taken back, replaced, too old, Ben suspended, without the right, without a role that he gave, a role that is gone. The same answer each time                                                                                                                                                                                                    |
| 25 to 32 | (S) The whole way with and without an account, with `Ana@Example.com` for `ana@example.com`. Each row of rule 29. Removed before and after the invitation was made. A role that was taken away after it. A closed sign-up with `core.signUpRole`: `finish` without `accept`, signing out and in again gives no role. Two at the same moment. Signed in with another address. A kill between `finish` and `accept` |

**Not tried yet:** all of it.

## Left out

- The first person of an app without a mail account, and of a new workspace (S-059.1). Until then the operator lets them in (RFC 38 rules 27 and 28).
- Other limits than those of rule 15. The story wants settings for them.
- A name for whoever is invited. An owner can give one afterwards (RFC 50).
- A second proof, such as a code of an app on the phone (S-034.3). It changes rule 1. From then on, `auth.step_up_required` has to name the ways that count, as S-034 wants. Until then there is one.
- Mail in the kit for tests, so a test of an app cannot invite yet.
- Suspending and removing members.

## Changes

- 2026-12-26: first version.
- 2026-12-26, by [RFC 70](./0070-signing-in-with-a-service.md), rule 1: coming in through a service is no fresh proof.
