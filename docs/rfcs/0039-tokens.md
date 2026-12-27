# RFC 39: Tokens

Status: accepted

Stories: S-061.1 to S-061.4, S-042.2 (what a token may do), S-043.4 (an answer with a secret), S-056.1 (tokens that somebody invented)

Decisions used: IDN-02, IDN-11, AUT-03, TEN-02, TRU-01, CON-16

Decisions added or changed: none

## Summary

A token lets a program work for a member, over every edge. It does what the member may do at that moment, or only the reading part of it. It ends after 90 days, can be replaced without a break, and can be stopped at once.

The app keeps a hash of the secret, never the secret. Every request looks the token up, so no server goes by what it knew before. RFC 38 says which roles a member has.

## Example

While an app is built, the command line makes a member and a token. The role `agent` of this app has a grant for `core.token.create`:

```
$ fw member add --roles agent
member:0197f0c2-0000-7000-8000-00000000000a

$ fw token create --as member:0197f0c2-0000-7000-8000-00000000000a --name shop --scope everything
fwt_ABEiM0RVRneImaq7zN3u_wGX8MIAAHAAgAAAAAAAAAECAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAsnXldmvZGnR_CL_KBE9yX4
This secret is shown once. The token "shop" ends on 2027-03-23.
```

A program uses it:

```
GET /api/v1/tickets?select=subject
Authorization: Bearer fwt_ABEi...
```

Later, Ana replaces the secret of her token. Both work for 7 days, so the shop never stops:

```
POST /w/acme/api/v1/core/token/replace
If-Match: "1"

{ "token": "0197f0c2-0000-7000-8000-0000000000f1" }

HTTP/1.1 200 OK

{ "id": "0197f0c2-0000-7000-8000-0000000000f1", "version": 2, "secret": "fwt_...", "endsAt": "2027-03-23T09:00:00.000Z" }
```

## Rules

### The secret

1. A secret is `fwt_` and 107 characters of base64url without padding. They are 80 bytes: 16 random ones, by which this secret is found and which have the form of a UUID of version 4, the 16 of the ID of the workspace, 32 random ones, and the **seal**, 16 bytes. All random bytes come from `node:crypto`.
2. The seal is the beginning of an HMAC with SHA-256 over the 64 bytes in front of it. Its key is 32 random bytes in `sys_token_key`, beside the directory (RFC 35 rule 2). There can be several ([RFC 63](./0063-tables-that-can-grow.md)): `migrate expand` makes the first one, and a seal counts if it fits one that has not ended. A new token gets the newest that was made 60 seconds ago or more. The first one of all seals at once, also if a second one is made within its first minute, because no server can know an older one. Each server reads them at the start and with every sign of life. A damaged one is left out, and the log has its ID. If an app goes from one workspace to many, they are copied with the row of `default` (RFC 35 rule 9), or every token would end. They are not made from `core.appKey`, so tokens go on after that key was replaced or lost.
3. A text has to be written exactly as rule 1 writes its bytes. The last character has two bits that mean nothing, so four texts have the same bytes, and only one of them is a secret.
4. The app keeps the SHA-256 of the whole text, and the first 12 characters, by which a person recognizes it. The secret itself stands in no table, log, report, history, event or error.
5. The form alone shows what it is: `fwt_[A-Za-z0-9_-]{107}`. The guide names it for programs that look for lost secrets.

### Who asks with a token

6. `whoAsks` (RFC 36 rule 22) takes the text after `Bearer` and checks the following. The first that fails is the answer:

   | Step | Checked                                                              | Answer                    |
   | ---- | -------------------------------------------------------------------- | ------------------------- |
   | 1    | The form and the seal (rules 1 to 3), without the database           | `auth.required`           |
   | 2    | Can the database of this workspace be asked?                         | `system.busy`             |
   | 3    | Is there a secret with these 16 bytes, this workspace and this hash? | `auth.required`           |
   | 4    | Is the member active?                                                | `auth.principal_inactive` |
   | 5    | Do the token and this secret still count (rules 12, 16 and 20)?      | `auth.token_ended`        |

7. Steps 3 to 5 are one statement, with the time of the database. It uses the pool and the limits of every other read. Both hashes and both seals are compared with `timingSafeEqual`.
8. Nothing of it is kept for the next request, also not that a text was wrong. The exception is what [RFC 64](./0064-fair-turns.md) rule 3 says, which decides about the queue for the database alone. A token that could not be looked up is never treated as if there were none.
9. A workspace in a secret that the directory does not have gives `auth.required`.
10. The asker is `{ kind: "token", token, member, scope }`, with the ID of the token and not of the secret. So the repeat key (RFC 23 rule 36) goes on after a replacement, and the history names both the member and the token.
11. `principalsOf` (RFC 38 rule 5) gives the roles of the member, if the member is active and the token was not stopped. Otherwise it gives an empty list. It does not look at the end, so a request that began before it is finished. The asker of the kind `token` always has its `scope`, and without one `runAction` throws a `TypeError`. So nobody can forget to pass it on.

### How long it lives

12. A token is made for a whole number of days, from 1 to 365, and for 90 if nobody says. Any other number gives `input.invalid`. It ends that many times 24 hours after it was made or last replaced. The clock is that of the database, here and in rules 15 and 16, so that all servers agree.

### Making one

13. `core.token.create` has the inputs `name`, 1 to 80 characters; `scope`, `everything` or `read`; and `days`. There is no default for `scope`. The token belongs to whoever asks.
14. The answer has `id`, `version`, `scope`, `secret` and `endsAt`. That of rule 16 also has `oldEndsAt`, until when the old secret counts.
15. A member can have 50 tokens that have not ended. One more gives `access.too_many_tokens`.

### Replacing the secret

16. `core.token.replace` has the inputs `token` and `oldDays`, a whole number from 0 to 7 and by default 7. It makes a new secret, and moves the end by rule 12. The secret that was the newest counts for `oldDays` more days, and not at all with 0. One that was replaced before ends at once, so at most two count.
17. It needs the version of the token, as `version` or in `If-Match`, although a token is no target: its `takesVersion` is true (RFC 14 rule 43). Without one, it gives `data.version_required`. `token replace` on the command line reads the version just before. So of two people at the same moment, one gets `data.version_conflict` and no secret.
18. Only the member of the token can do it. Whoever may list all tokens (rule 24) gets `access.denied` for one of somebody else, and everybody else `data.not_found`.
19. A token that ended or was stopped gives `auth.token_ended`. The error has `fields: ["token"]`, so a program can tell it from the end of its own sign-in.

### Stopping one

20. `core.token.stop` has the input `token`. From then on, no secret of it counts, on every server. Nothing starts it again. Suspending a member stops none: their tokens rest, and work again if the member comes back.
21. The member of the token needs no right for that. For the token of somebody else, one needs `core.token.stop`. Without it, the answer is `data.not_found`, as for an ID that nobody has. Whoever is no owner also has to hold each role of its member (RFC 38 rules 18 to 21), or it is `access.not_held`.
22. Stopping one that was stopped or has ended succeeds. An ended one is then marked as stopped, and one that was stopped before does not change.

### Seeing them

23. `core.token.list` is a question, as `core.role.list` is (RFC 38 rule 24), with 200 at a time. Each entry has the ID, version, name, member, scope, when it was made, ends or was stopped, and for each secret that counts its first characters, its end and when it was last used.
24. Without the right `core.token.list`, a member gets only their own. With `token`, it gives this one, and `data.not_found` if there is none that the asker may see.
25. `unused` is true if no secret of the token was used within the last 90 days, and it was made longer ago than that.
26. "Last used" is right to the hour. The server writes it after the answer, at most once an hour for each secret, in a transaction of its own. If that fails, nobody hears of it, and the next request tries again. In a workspace that cannot be written to, it is not written.

### What a token may do

27. With the scope `read`, every action gives `auth.missing_scope`, whatever it changes. A dry run and an action that another one calls do too. Questions work.
28. Only a member who asks in person can make, replace or stop a token: RFC 38 rule 12 holds for these three actions as it does for roles. So a token, an agent, an account for a service and a job get `access.person_only`. No code of an app or a plugin takes part in these actions (RFC 38 rule 11). This comes before rule 27, because more scope would not help.
29. `core.token.create` needs the right of this name, `core.token.create`. Making and replacing need the proof of RFC 38 rule 13, `auth.step_up_required`. Stopping does not. Replacing needs no right, and stopping none for a token of one's own, so step 2 of RFC 23 asks for none there, and rule 21 is tested once the token was read. The ID of a token names no collection, so step 5 of RFC 23 does not look it up. `allow("core.token.replace")` gives `access.invalid_rule`: it would promise something that does not exist.
30. `owner` (RFC 38 rule 9) also has `core.token.create`, `core.token.list` and `core.token.stop`. _Changed by [RFC 71](./0071-forms-in-code.md) rule 33._

### Its history

35. Making, replacing and stopping are each one entry in the history of the member of the token, as a role is (RFC 38 rule 22): the action, who did it, when, and the field `core.tokens` with the ID and the name of the token. It raises the `version` of the member. Nothing of the secret is in it, also not its first characters. Stopping one that was stopped before writes nothing.
36. `history` shows these entries only to the member and to somebody with the right `core.token.list`. For everybody else they are missing, and nothing says so, as in RFC 38 rule 23.

### An answer with a secret

31. The secret is not in the answer that is kept with a repeat key (RFC 23 rule 37). In its place stands that there was one. A repeat gives `request.replay_unavailable`: it does not run again, and the text says that the token is there and that its secret can be replaced.
32. A dry run makes no secret, and its answer has none. Only actions of the core can have an answer like this. `CatalogAction` names the field in `secretOutput`, and the description of RFC 37 says that it is shown once.

### On the command line

33. `token create`, `token replace` and `token stop` run the actions with the asker of `--as` (RFC 26 rules 36 to 38). In production they give `cli.sign_in_required`.
34. The secret goes to standard output alone, and everything else to standard error. So it can be passed on without being shown.

## Tables and types

On PostgreSQL. MariaDB has the types of RFC 17 rule 6, and the names of keys follow RFC 17 rule 18.

```sql
CREATE TABLE "sys_token" (
  "workspace_id" uuid           NOT NULL,
  "id"           uuid           NOT NULL,
  "version"      bigint         NOT NULL,
  "member_id"    uuid           NOT NULL,
  "name"         varchar(80)    NOT NULL,
  "scope"        varchar(20)    NOT NULL, -- 'everything' or 'read'
  "days"         integer        NOT NULL,
  "made_at"      timestamptz(3) NOT NULL,
  "ends_at"      timestamptz(3) NOT NULL,
  "stopped_at"   timestamptz(3),
  "stopped_by"   uuid,
  PRIMARY KEY ("workspace_id", "id"),
  FOREIGN KEY ("workspace_id", "member_id") REFERENCES "sys_member" ("workspace_id", "id")
);
CREATE INDEX ON "sys_token" ("workspace_id", "member_id");
CREATE TABLE "sys_token_secret" (
  "workspace_id" uuid           NOT NULL,
  "id"           uuid           NOT NULL, -- the first 16 bytes
  "token_id"     uuid           NOT NULL,
  "hash"         varchar(71) COLLATE "C" NOT NULL, -- 'sha256:...', as in sys_made
  "first"        varchar(12)    NOT NULL,
  "made_at"      timestamptz(3) NOT NULL,
  "ends_at"      timestamptz(3),          -- absent: the end of the token
  "used_at"      timestamptz(3),
  PRIMARY KEY ("workspace_id", "id"),
  FOREIGN KEY ("workspace_id", "token_id") REFERENCES "sys_token" ("workspace_id", "id")
);
CREATE INDEX ON "sys_token_secret" ("workspace_id", "token_id");
CREATE TABLE "sys_token_key" ( -- beside sys_directory
  "id" uuid NOT NULL PRIMARY KEY,
  "key" varchar(43) COLLATE "C" NOT NULL, -- the 32 bytes as base64url
  "made_at" timestamptz(3) NOT NULL,
  "ends_at" timestamptz(3) -- absent: the newest
);
```

Tokens and secrets that ended are kept, so rule 6 can tell them from one that never was.

```ts
// data
export interface TokenStore {
  whoAsks(secret: string): Promise<TokenAnswer>; // rules 6 to 9
  create(save: Save, by: Asker, token: NewToken): Promise<MadeToken>;
  replace(save: Save, by: Asker, token: string, oldDays: number): Promise<MadeToken>;
  stop(save: Save, by: Asker, token: string): Promise<void>;
  list(at: At, of: { readonly member?: string; readonly token?: string; readonly after?: string }): Promise<TokenPage>;
}
export type TokenAnswer =
  | {
      readonly kind: "token";
      readonly asker: Asker;
      readonly workspaceId: string;
    }
  | { readonly code: "auth.required" | "auth.principal_inactive" | "auth.token_ended" | "system.busy" };
export interface NewToken {
  readonly name: string;
  readonly scope: "everything" | "read";
  readonly days: number;
}
export interface MadeToken {
  readonly id: string;
  readonly version: number;
  readonly secret: string;
  readonly endsAt: string;
}
```

For the text `fwt_ABEi…9yX4` of the example, the first 16 bytes are `00112233445546778899aabbccddeeff`, the workspace is `0197f0c2-0000-7000-8000-000000000001`, the 32 bytes are all `02`, and those of the key all `01`. Its SHA-256 is `c41a5f9c139f31494873316e8d404f32dca7b1ab897d92ca5531ba312357757c`.

```
packages/core/data/src/tokens/   tokens.ts  secret.ts  create.ts  who-asks.ts  used.ts
```

## Errors

| Code                         | When                | What to do                                        |
| ---------------------------- | ------------------- | ------------------------------------------------- |
| `auth.required`              | Rules 6 and 9       | Send a secret of this app, in `Authorization`     |
| `auth.principal_inactive`    | Rule 6              | The member was suspended or removed. Ask an owner |
| `auth.token_ended`           | Rules 6 and 19      | Make a new token                                  |
| `system.busy`                | Rule 6              | Try again later                                   |
| `auth.missing_scope`         | Rule 27             | Use a token with the scope `everything`           |
| `access.person_only`         | Rule 28             | A person has to do this                           |
| `access.denied`              | Rules 18, 21 and 29 | Ask for a role with this right                    |
| `auth.step_up_required`      | Rule 29             | Prove again who you are                           |
| `access.not_held`            | Rule 21             | Ask an owner                                      |
| `access.too_many_tokens`     | Rule 15             | Stop one that is not used                         |
| `request.replay_unavailable` | Rule 31             | Replace the secret, or stop the token             |
| `input.invalid`              | Rules 12, 13 and 16 | The fields are named                              |
| `data.version_required`      | Rule 17             | Read the token, and send its version              |
| `data.version_conflict`      | Rule 17             | Read the token again                              |

If several apply, the first counts: `access.person_only`, `auth.missing_scope`, `access.denied` of rule 29, `auth.step_up_required`, `input.invalid`, `data.version_required`, `data.not_found` or the `access.denied` of rule 18, `auth.token_ended`, `data.version_conflict`, `access.not_held`, `access.too_many_tokens`.

## Security and tenancy

- **A token never exceeds its member:** it has no rights of its own, and the roles are read again in each transaction (AUT-03).
- **Workspaces:** the secret names one, and its row is looked up with it. Another workspace in the address gives `workspace.not_found` (RFC 36 rule 16).
- **Somebody reads the database:** they find hashes of 32 random bytes, which cannot be guessed. So a slow hash would only cost time.
- **Somebody gets the key of the seal:** they can make texts that reach the database, and no more. The hash still has to be there.
- **Invented tokens:** nearly all end at step 1, which took 5 µs in a trial and needs no connection.
- **A lost secret:** stopping counts from the next request on every server, because nothing is kept.
- **It takes away** a token, with `core.token.stop`, and the old secret, with `core.token.replace`. S-074.4 wants a note of both outside the database: the IDs of the workspace and the token, the kind and the time. The design of S-074 says how. Until then, a backup that is put back brings both back. The page for operators says so, and to look through the list.
- **After a leak,** the old secret has to go at once: `oldDays: 0`, or stopping. The guide says so where it explains replacing.
- **A cluster with several writers:** a server can be behind by the changes that it has not applied yet. `whoAsks` and `principalsOf` therefore read as `strong` does in RFC 27.
- **Two at the same time:** rule 17 for replacing. Rule 15 counts while the row of the member is locked, so two at once do not make a 51st.

## What we did not choose, and why

| Alternative                                 | Why not                                                                                                                                        |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| A token that carries its rights (JWT)       | No look-up. But then it cannot be stopped at once, and would keep rights that the member lost                                                  |
| A checksum without a key                    | No table for the key. But anybody could make texts that pass, and each would take a connection to the database                                 |
| The key of the seal as a setting            | It would not stand in the database. But it is one more secret that has to be made and kept, for something that does little harm if it is known |
| Keeping the answer of `whoAsks` for seconds | Less work for each request. But a stopped token would go on that long. It can come once the look-up was measured and is too slow               |
| The workspace not in the secret             | 21 characters less. But then a table of all tokens beside the directory has to be right at every moment                                        |
| A list of actions as the scope              | A smaller danger from a lost token. It comes later as a third kind of scope, and changes nothing here                                          |

## How to test it

| Rules    | Test                                                                                                                                                                                                                                                          |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 5   | Without a database: the example above, byte by byte. Each of the 111 characters changed once: none passes. The three other texts with the same bytes do not either. After a run with every action, the secret is in no table, log or report                   |
| 6 to 11  | Each line of the table, and each pair of neighbors at once. For step 1, the database gets no statement. The database is stopped between two requests: `system.busy`. A member who loses a role between two requests. A token that ends while its request runs |
| 12 to 19 | 0, 1, 365 and 366 days. Three replacements in a row: two secrets count. Ten on one day: the end is that of the last. Two at the same moment. `oldDays` 0. The token of somebody else, with and without the right to list. One that ended                      |
| 20 to 26 | Stopped on one server, used on another at once. Stopped twice. The token of an owner, stopped by somebody who is none. 100 requests in one hour write `used_at` once. A list never has a secret                                                               |
| 27 to 30 | `read` with a question, an action, a dry run, and one that would give a role. An agent, a service and a job of an owner make a token. `calls`, `ctx.run` and each kind of hook for each of the three actions. A token without a scope                         |
| 35, 36   | Each of the three actions, read by the member, by Tom with `core.token.list`, and by Tom without it: there he finds only a gap in the versions. Stopped twice: one entry                                                                                      |
| 31, 32   | The same key twice: `request.replay_unavailable`, one token, and no secret in `sys_request_key`                                                                                                                                                               |
| 33, 34   | The secret of the command works over REST. Standard output is the secret and a line break                                                                                                                                                                     |

**Tried so far:** the example, made with Node.js 26.15 and with Python, gave the same text and hash. The three other texts were taken for the same bytes by `Buffer.from`, so rule 3 is needed.

**Not tried yet:** the tables, and what the look-up costs for each request on both databases. Rule 8 is looked at again if it takes more than 1 ms on the same network.

## Left out

- Accounts for services: they need a list of their own and rules for who knows the secret. The table then gets a second kind of owner.
- A shorter longest time that an app sets (S-061.1). It ends tokens that exist, so it comes with the mails that warn of an end.
- Ending the work that a stopped token began (S-061.4), with the design of jobs. Until then there is no such work. That design also has to keep which secret began it: the asker of rule 10 names only the token, and an old secret can end alone.
- Blocking a user everywhere, with the design of signing in. A token then ends with its user.
- Limits for each token (S-056), a list of actions as the scope, agents, and share links.

## Changes to other RFCs

They come with a small change of their own, after this one is accepted.

- RFC 14: `secretOutput` in `CatalogAction`, for the core alone. RFC 23: rules 27, 28 and 31 here, and `scope` in the asker of the kind `token`.
- RFC 26: the three commands of rule 33.
- RFC 35: `sys_token_key`, rule 9 for its row, and the right of the app's account to read it.
- RFC 36 rule 12: step 6 can also give `system.busy`.
- RFC 38 rule 9: the rights of rule 30. RFC 25 rule 32: rule 36 here, beside RFC 38 rule 23.

## Changes

- 2026-12-23, `hash` and `key` are text. No table of the framework has a type for bytes, and RFC 16 has no form for them.
- 2026-12-24, rule 1: the first 16 bytes are a UUID of version 4, with a new example. MariaDB refused 149 of 600 random ones in a column of the type `uuid`.
- 2026-12-24, rules 12, 15 and 16: the clock, and which lock the count uses.
- 2026-12-24, the order of the errors: a version that is missing is seen before the token is read. The interface as it is built.
- 2026-12-25, by RFC 64: rule 8.
- 2026-12-25, by RFC 63, rule 2: several keys.
