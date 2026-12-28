# RFC 45: Signing in with a password

Status: accepted

Stories: S-089.1 to S-089.3, S-033.2 (in part), S-033.4, S-034.1 (closing one's own), S-034.3 (`basic`), S-034.4 (in part). What is missing stands under "Not yet"

Decisions used: IDN-01 to IDN-05, IDN-07, IDN-15, TEN-03, FND-04, BEH-01, BEH-02, AUT-01

Decisions added or changed: IDN-03 stays ([ADR 7](../decisions/adr/0007-better-auth-for-passwords-and-sign-ins.md))

## Summary

A person gives an address, gets a link, chooses a password, and is signed in. The framework owns the users, the links, the sign-ins and the cookie. A plugin, the **provider**, does only what has to do with the password itself. The first one uses Better Auth.

This is the first part: one realm and passwords. Rule 1 says from when on it is there in production.

## Example

`app.config.json` has:

```json
{
  "plugins": ["@scope/auth-better", "@scope/edge-rest"],
  "providers": { "core.auth": "@scope/auth-better" }
}
```

And `.env` has `APP__CORE__SIGN_UP=true`, so signing up is open on this computer and not yet in production (RFC 26 rule 45).

After opening the link of RFC 31 rule 13, Ana signs up from a page of the app, or with `curl` and the cookie of that link:

```
POST /.auth/sign-up    {"address": "Ana@example.com"}
200                    {"data": {"sent": true}}
```

The window in which the app was started shows what the mail would say:

```
Mail to ana@example.com: finish signing up with this code, within 7 days:
  q7Jm…43 characters
```

```
POST /.auth/link       {"link": "q7Jm…"}
200                    {"data": {"for": "sign-up", "address": "ana@example.com"}}

POST /.auth/finish     {"link": "q7Jm…", "password": "correct horse battery"}
200                    {"data": {"user": "0197f0c2-…"}}
Set-Cookie: sign-in-3000=…; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax
```

Ana is signed in, and a member of nothing: `GET /api/v1/tickets` gives `workspace.not_found`. Once the operator has made her a member with a role, the same request gives her tickets.

If the operator wants to let in everybody who signs up, one more setting does it: `APP__CORE__SIGN_UP_ROLE=customer`. Then Ana is a member with the role `customer` as soon as she is signed in, and her first request already gives what this role may read.

## Rules

### When it is there

1. Until RFC 51 and RFC 52 are built, the addresses of rule 21 exist only in development. In production each of them gives `request.unknown_address`, and no cookie of a sign-in counts. Once both are built, this rule is gone.
2. They also need a provider that `providers` names for `core.auth`. If one or more plugins provide it and `providers` names none, the app does not start: `plugin.not_chosen`. For this capability it takes the place of `plugin.several_providers`, and RFC 8 rule 24 does not hold. So no plugin gets this place by only being installed. An app without any provider for it starts, and nobody can sign in with a password.
3. A plugin with `core.auth` under `requires` gives `plugin.invalid_manifest`, and `ctx.use("core.auth")` therefore `plugin.undeclared_capability`. Only the framework calls the provider.
4. `core.signUp` is a new setting, `true` or `false`, by default `false`. With `false`, `/.auth/sign-up` gives `access.denied` for every address. Links that were sent before still work.

### Addresses

5. An address is tested by rule 6 as it came. Only then it is made small with `toLowerCase()`, and it is kept and compared like that. In the other order, the sign for Kelvin would become an ordinary `k`, and so another address.
6. It has at most 254 characters and matches `^(?!\.)(?!.*\.\.)[A-Za-z0-9_'+.-]*[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$`. Otherwise it is `input.invalid`. That is what the library takes. An address with other letters, such as `é`, is refused for now, and never taken for one without the accent.

### Links

7. A link is 32 random bytes from `node:crypto`, written as base64url. The table has its SHA-256.
8. There is one row for each realm, kind and address. A new link replaces the row, so only the newest one counts, also if two are asked for at the same moment.
9. A link for signing up counts for 7 days, by the time of the database.
10. Using a link deletes its row, in the transaction that does what it is for. If that fails, the row is still there. Of two uses at the same moment, one waits for the other and then finds nothing.
11. Each reason why a link does not count gives the same `auth.failed`: unknown, used, replaced or too old.

### Signing up

12. `/.auth/sign-up` looks for a user with this address and writes a link, in one transaction. Both are done for a taken address too, so the answer comes as fast. The link of a taken address is given to nobody: the mail only says that somebody tried.
13. The mail is made after the transaction. The answer does not wait for it, and is the same for a free and a taken address.
14. How it is sent, and that development only shows it, stands in RFC 51.
15. `/.auth/link` shows the address and the kind of a link, and changes nothing.
16. `/.auth/finish` uses the link, makes the user and the password through the provider, and signs the person in, all in one transaction. The user exists only from then on. So somebody who signs up with the address of another person keeps nobody from it. If the address has a user by then, it is `auth.failed`.

### Passwords

17. A new password has at least 15 characters, counted as code points, and at most 512 UTF-16 units. Otherwise it is `input.invalid`, which names the field and what is expected, and never the value. The same holds for one that is too easy to guess (RFC 52 rule 15). When signing in, one with more than 512 gives `auth.failed` without asking the provider.
18. The provider makes and tests the hash. It uses `scrypt`, in the threads of Node.js, so other requests go on meanwhile.

### Signing in and out

19. `/.auth/sign-in` gives the same `auth.failed` for a wrong password and an unknown address. The provider computes a hash in both cases, so that they take equally long.
20. Each success makes a new sign-in with a new secret. If the request brought the cookie of an older one, that one is deleted in the same transaction that makes the new one. That transaction first looks whether the password is still the one that was tested (RFC 51 rule 18). So if the database goes away, a link is not used up and no password is set without a sign-in. `/.auth/sign-out` deletes the row of the cookie that came with it and takes the cookie away. It succeeds also without one. But if it finds no row, it deletes once more, over a connection taken anew: a server that stood still while the accounts moved to a control database (RFC 35 rule 9) finds out then, and answers `system.busy`. The cookie stays, because the sign-in still counts. If the cookie comes more than once (RFC 36 rule 22), both do this for all of them, one after the other, and nothing is refused. If one fails, the cookie stays, and asking again ends the rest. The server can only take away the cookie that it set itself. One with another `Path` or for a parent address stays in the browser, and other requests are refused until the person deletes it. That can happen in development alone: a browser takes a cookie that begins with `__Host-` only for this host and with `Path=/`, so there is never a second one.

### The addresses

21. `http` answers these itself, all with `POST`. Rule 51 adds one with `GET`. No edge takes part, because no asker and no workspace is known yet:

    | Address               | Body                  | `data`           |
    | --------------------- | --------------------- | ---------------- |
    | `/.auth/sign-up`      | `address`             | `sent`           |
    | `/.auth/new-password` | `address`             | `sent`           |
    | `/.auth/link`         | `link`                | `for`, `address` |
    | `/.auth/finish`       | `link`, `password`    | `user`           |
    | `/.auth/sign-in`      | `address`, `password` | `user`           |
    | `/.auth/sign-out`     | none                  | `signedOut`      |

    The body is read by RFC 36 rules 10 and 11. A field that is missing, not listed or no text gives `input.invalid`. Another method gives `request.wrong_method`.
22. Steps 1 to 3 of RFC 36 rule 12 come first. In development, a request without the cookie of the link is a stranger's here, also with the cookie of a sign-in. Step 5 follows, and then the rule for the address. Steps 6 to 9 do not take place.
23. Step 5 is stricter here. A request with `Sec-Fetch-Site` or `Origin` has to pass RFC 36 rule 19, also if it brings no cookie of a sign-in. Otherwise another website could sign a visitor in as somebody else. A request with neither passes, unless it brings such a cookie: it does not come from a browser.
24. These are no actions (BEH-01): there is no workspace, and nobody asks yet. They are the only changes from outside that are none. What rule 44 changes in a workspace stands in its history like an action.

### The cookie

25. Its name is `sign-in-<port>` in development, because a browser gives a cookie to all ports of a computer. It has `Path=/`, `HttpOnly`, `SameSite=Lax` and `Max-Age` of 30 days. It has no `Secure`, because there is no `https`. In production it will be `__Host-sign-in` with `Secure` (IDN-05).
26. Its value is the secret, a dot, and a seal: the first 16 bytes of HMAC-SHA-256 over `sign-in`, a zero byte and the secret, in base64url. The key is that of the tokens ([RFC 39](./0039-tokens.md) rule 2), so signing in needs none from `core.appKey`. The seal only says that this app made the secret, and decides in which queue for the database a request waits ([RFC 64](./0064-fair-turns.md) rules 2 and 3). A sign-in is still found by the hash of its secret, without the seal, and one without a right seal counts as well.

### Who asks

27. For a cookie of a sign-in, `whoAsks` (RFC 36 rule 22) reads the row by the SHA-256 of its value, with one statement, which goes alone ([RFC 16](./0016-connections-and-transactions.md) rules 93 to 98), and the time of the database. A row that has not ended gives `{ kind: "user", user, proven }`, where `proven` says whether it was made within the last 10 minutes ([RFC 66](./0066-inviting-people.md) rule 1). Everything else is `auth.required`, the same for each reason.
28. The provider is not asked for this, and nothing is kept for the next request but what RFC 64 rule 3 says, which decides about the queue alone. So a sign-in that was closed on one server is refused with the next request on each (IDN-04).
29. A sign-in ends 30 days after it was made. Using it does not make that later.
30. If the database cannot be asked, the answer is `system.busy`, here and at each address of rule 21. It is never that of somebody unknown.
31. A sign-in says who somebody is. What they may do comes from `memberOf` and the roles (RFC 38).

### The provider

32. The provider has the functions of `AuthProvider`. A third one, `hash`, makes the hash of a new password and gets no store (RFC 51 rule 19). For the other two the following holds. As in each service, a function gets its own context and one input (RFC 8 rule 43). The input has the address, the password and an `AccountStore`, whose functions belong to this one call. After the call they throw a `TypeError`, so a provider cannot keep them. For `signUp`, all of them run in the transaction of rule 16. For `signIn`, each one takes a connection for itself and gives it back. So nobody who guesses passwords holds a connection while a hash is computed, which takes about 100 ms. A store is no plain data, so RFC 8 rule 4 does not hold here, and `core.auth` does not stand in `Capabilities`. So `ctx.use("core.auth")` is a mistake for the compiler too.
33. If a function of the store fails during the call, that error counts, whatever the provider makes of it or answers. So a conflict is repeated and a database that is away gives `system.busy`, also when the library hides the error. If the provider throws for another reason, the answer is `system.unexpected`. Only the name of that error goes to the log, because its text could hold an address.
34. `@scope/auth-better` calls `auth.api.signUpEmail` and `auth.api.signInEmail` of the library, and `hashPassword` for `hash`, and nothing else. The handler of the library, which answers over HTTP, is connected to nothing.
35. Its adapter turns the five calls that these two make into functions of the `AccountStore`. Each other call throws. So an update of the library that asks for more is noticed by a test and never answered wrongly.
36. The adapter opens no transaction and repeats nothing. The framework does both: after a conflict it repeats the whole transaction of rule 16 (RFC 16).
37. The version of the library is exact in `package.json`. Its cookies, its messages home, its limits and its log are off. Its `secret` is made of random bytes at each start, because nothing that it signs is used.

### Who can reach it

38. The four tables stand in the database of the directory (RFC 35 rule 2) and are reached only through functions of `database` with a name, as RFC 35 rule 39 says. No collection, question, grant or `ctx.data` can name them.
39. The account of the app (RFC 19 rule 52) gets these rights: read and add in all four tables, change in `sys_user_password` and `sys_link`, and delete in `sys_sign_in` and `sys_link`. RFC 52 has those in `sys_try`. A user is never deleted by it.
40. When an app goes from one workspace to many, the first `migrate expand` moves the four tables into the control database together with the row of `default` ([RFC 35](./0035-workspaces.md) rule 9). The tries of [RFC 52](./0052-counting-tries.md) are left behind and deleted: they count for a short time only. The IDs stay, so each member still belongs to their user, and sign-ins go on.
41. `userOf(address)` of `control-plane` gives the ID of a user. Only code of the operator can call it, to make somebody a member. No action, edge or plugin gets it.

### Who comes in by signing up

42. `core.signUpRole` is a new setting: the name of one role. By default it is absent, and then signing in makes nobody a member. Only the operator gives it. No plugin and no workspace can set or change it.
43. The role has to be one of `access/`. `core.owner`, `public`, the role of a plugin and any other name give `settings.invalid_value`, which names the setting, and the app does not start. So does every value in an app with `workspaces` `many`, because nobody could say into which one a stranger belongs. The step `access` of RFC 20 tests this, once the roles were read.
44. Each transaction that adds a sign-in (rules 16 and 20, RFC 51 rule 17) looks for a row of this user in `sys_member`, without a lock. If there is one, whatever its state, nothing more happens: no role is added, and nobody who was suspended or removed gets in again. If there is none, `core.signUp` is `true` and rule 42 names a role, it makes them a member with this role alone, as RFC 35 rule 32 does, and without a name. RFC 35 rule 16 holds here too: if the workspace is suspended or deleted, this fails, and rule 45 follows.
45. If that fails, there is no sign-in either, and the link still counts. So nobody is in without the role, and nobody is a member who did not get in.
46. The rows of accounts are locked first and `sys_access` (RFC 38 rule 4) after them, here and in every later design that has both in one transaction. If two sign-ins of one person run at the same moment, the second one waits for the first, is repeated, and finds the member.
47. The history of the member has one entry of the kind `create`, with `version` 1 and the role in it (RFC 38 rule 22). It has the action `core.role.give` with the cause `sign_up` and without `by`. So an owner sees when they came in, with which role, and that nobody let them in. The framework makes this change itself, as for `member add` (RFC 38 rule 25): no hook of the app or a plugin runs, and nobody can call it. History and outbox are written in the same transaction, as for every action (RFC 24 rules 33 and 43), so whoever listens for new members hears `created` for this one too.
48. A request never makes a member, also not with a sign-in from before the role was named. That person signs in once more.
49. Whoever makes their account with the link of an invitation gets no role by rule 44 in that transaction (RFC 66 rule 27).
50. The setting opens no door by itself: with `core.signUp` `false`, rule 4 holds, and nobody becomes a member by rule 44, also not somebody who has an account already. An account can then come from the operator (RFC 38 rule 28), from an invitation (RFC 66) or from an older link, and none of them brings this role. To let in nobody new, the operator closes the sign-up or takes `core.signUpRole` away. This counts once no process with the old value runs. Who came in before stays a member.

### Who is signed in

A page asks this to show either the name of the person or its form for signing in:

```
GET /.auth/me        with the cookie of Ana, in an app with one workspace
200                  {"data": {"signedIn": true, "member": {"id": "0197f0c2-…00a", "name": "Ana Silva", "roles": ["agent"]}}}

GET /w/acme/.auth/me the same in an app with several
200                  {"data": {"signedIn": true, "member": {"id": "0197f0c2-…00a", "name": "Ana Silva", "workspace": "acme", "roles": ["agent"]}}}

GET /.auth/me        without a cookie
200                  {"data": {"signedIn": false}}
```

51. `GET /.auth/me` says whether the cookie of this request is a sign-in that counts (rule 27). It is the only address of this kind with `GET`. The others keep `POST`, and rule 1 holds for it too.
52. Nobody is signed in without a cookie, with one that is unknown or has ended, and with one that comes twice. The answer is 200 with `signedIn: false` each time, the same for every reason. It is no error, because a page asks this before anybody has signed in.
53. The workspace is found as for every request ([RFC 35](./0035-workspaces.md)), so in an app with several it is `GET /w/acme/.auth/me`. `member` has the ID, the name, the name of the workspace and the roles there. `name` is absent if the member has none, and `workspace` in an app with one, because nothing names it there.
54. `member` is absent if there is none. That is the same for a workspace that nobody knows, one that is not active, one to which the person does not belong, one in which they are suspended, and a request that names none. So nobody learns which companies there are.
55. `roles` has the names of the roles that count now, sorted with `<`. One that the app does not have any more is left out ([RFC 38](./0038-the-roles-of-a-member.md) rule 3).
56. If the database cannot be asked, rule 30 holds: `system.busy`, and never `signedIn: false`. Otherwise somebody who is signed in would see the form and type their password.
57. The sign-in, the state of the member and the roles are read from the database for each request, and nothing of them is kept. So a role that was taken away is missing in the next answer.
58. The answer never has the address or the user, and nothing about anybody else.
59. A token without a cookie counts as nobody here: a program knows who it is. With both, the answer is `auth.required`, as everywhere (RFC 36 rule 20).
60. Asking changes nothing: no sign-in gets longer, and no cookie is set or taken away.
61. The answer has `Cache-Control: no-store`. Rule 22 holds. In place of rule 23, what holds for every other `GET` holds here too (RFC 36 rule 18): a request with the cookie and without `Origin` or `Sec-Fetch-Site` gets its answer. A page that is made on a server asks like that, and asking changes nothing.
62. **It gives no right, and says none.** A page can hide a button by it. Whether somebody may do something is decided by the request that does it.

## Tables and types

On PostgreSQL. MariaDB has the types of RFC 16 rule 38, and the names of keys follow RFC 17 rule 18. They belong to the framework, so they have no `workspace_id`.

```sql
CREATE TABLE "sys_user" (
  "id"      uuid                     NOT NULL PRIMARY KEY, -- version 7
  "realm"   varchar(40) COLLATE "C"  NOT NULL,             -- 'main', until there are several
  "address" varchar(254) COLLATE "C" NOT NULL,
  "made_at" timestamptz(3)           NOT NULL,
  UNIQUE ("realm", "address")
);
CREATE TABLE "sys_user_password" (
  "user_id" uuid         NOT NULL PRIMARY KEY REFERENCES "sys_user" ("id"),
  "hash"    varchar(500) NOT NULL                          -- as the provider writes it
);
CREATE TABLE "sys_sign_in" (
  "hash"    varchar(71) COLLATE "C" NOT NULL PRIMARY KEY,  -- 'sha256:...'
  "user_id" uuid           NOT NULL REFERENCES "sys_user" ("id"),
  "made_at" timestamptz(3) NOT NULL,
  "ends_at" timestamptz(3) NOT NULL
);
CREATE INDEX ON "sys_sign_in" ("user_id");
CREATE TABLE "sys_link" (
  "realm"   varchar(40) COLLATE "C"  NOT NULL,
  "kind"    varchar(20) COLLATE "C"  NOT NULL,             -- 'sign-up'
  "address" varchar(254) COLLATE "C" NOT NULL,
  "hash"    varchar(71) COLLATE "C"  NOT NULL UNIQUE,      -- 'sha256:...'
  "ends_at" timestamptz(3)           NOT NULL,
  PRIMARY KEY ("realm", "kind", "address")
);
```

```ts
// contracts, and through it sdk
// `services` of PluginCode also gets  "core.auth"?: AuthProvider
export interface AuthProvider {
  /** The secret of the new sign-in. `undefined`: the address has a user. */
  signUp(ctx: PluginContext, call: PasswordCall): Promise<string | undefined>;
  /** `undefined`: wrong password or unknown address. */
  signIn(ctx: PluginContext, call: PasswordCall): Promise<string | undefined>;
}
/** The one input of a call. */
export interface PasswordCall {
  readonly store: AccountStore;
  readonly address: string;
  readonly password: string;
}
export interface AccountStore {
  userByAddress(address: string): Promise<{ readonly id: string; readonly passwordHash?: string } | undefined>;
  makeUser(address: string): Promise<string>;
  setPassword(user: string, hash: string): Promise<void>;
  /** At least 32 characters. The store keeps the hash alone, and sets the end. */
  makeSignIn(user: string, secret: string): Promise<void>;
}

// kernel. `undefined`: no plugin provides it
export function authProviderOf(app: LoadedApp): PasswordCheck | undefined;
// contracts, not sdk: how the framework calls it. The kernel adds the context
export interface PasswordCheck {
  signUp(call: PasswordCall): Promise<string | undefined>;
  signIn(call: PasswordCall): Promise<string | undefined>;
}

// control-plane, which gets a PasswordCheck
export interface Accounts {
  askToSignUp(address: string): Promise<Outcome<{ readonly mail: AccountMail }>>;
  lookAt(link: string): Promise<Outcome<{ readonly for: "sign-up"; readonly address: string }>>;
  finish(link: string, password: string, older?: readonly string[]): Promise<Outcome<SignedIn>>;
  signIn(address: string, password: string, older?: readonly string[]): Promise<Outcome<SignedIn>>;
  signOut(secrets: readonly string[]): Promise<void>;
  whoAsks(secret: string): Promise<{ readonly user: string } | undefined>;
  userOf(address: string): Promise<string | undefined>; // rule 41
}
// `makeAccounts` also takes this. Absent: rule 44 makes nobody a member
export interface LetIn {
  readonly workspace: string; // the ID of the only one
  readonly role: string;
}
export interface SignedIn {
  readonly user: string;
  readonly secret: string;
}
/** Without `link`: the address has a user, and somebody tried. */
export interface AccountMail {
  readonly to: string;
  readonly link?: string;
}
```

`Outcome` is `{ ok: true } & T` or `{ ok: false, code, fields? }`. `openServer` of RFC 36 gets `accounts` without `userOf`, and `sendMail`. If the database does not answer, each function rejects with an error that `http` knows from `find` (RFC 36).

```
packages/core/database/src/accounts/       users.ts  sign-ins.ts  links.ts
packages/core/control-plane/src/accounts/  accounts.ts  sign-up.ts  sign-in.ts  store.ts
packages/core/http/src/accounts/           answer.ts  cookie.ts
packages/plugins/auth-better/src/          index.ts  provider.ts  adapter.ts
```

## Errors

| Code                      | When                    | What to do                                          |
| ------------------------- | ----------------------- | --------------------------------------------------- |
| `auth.failed`             | Rules 11, 16, 17 and 19 | Try again, or ask for a new link                    |
| `auth.required`           | Rule 27                 | Sign in                                             |
| `auth.cross_site`         | Rule 23                 | Send it from a page of the app                      |
| `access.denied`           | Rule 4                  | Ask whoever runs the app                            |
| `input.invalid`           | Rules 6, 17 and 21      | The fields are named                                |
| `system.busy`             | Rule 30                 | Try again later                                     |
| `system.unexpected`       | Rule 33                 | Give whoever runs the app the number of the request |
| `settings.invalid_value`  | Rule 43, at the start   | Name a role of `access/`, or take the setting away  |
| `plugin.not_chosen`       | Rule 2, at the start    | Name the plugin under `providers`, or remove it     |
| `plugin.invalid_manifest` | Rule 3, at the start    | Remove the line from `requires`                     |

The codes with `auth.` give 401 or 403 by RFC 36 rule 35. `access.denied` comes before `input.invalid`.

## Security and tenancy

- **Whether somebody has an account** is told by no answer, and by no time (rules 12, 13 and 19). Whoever can read the mailbox sees it.
- **Somebody reads the database:** links and secrets of sign-ins are hashes of values that cannot be guessed. Passwords are slow hashes.
- **An address of somebody else:** signing up with it sends them a mail and does nothing more. It can also replace the link that they asked for themselves, five times an hour at most (RFC 52).
- **A link that was passed on:** `/.auth/link` shows for whose address it is before anything is chosen. The page of an app has to show it. The guide says so.
- **A secret that was there before:** signing in never uses it again (rule 20).
- **Workspaces:** a sign-in names none. Each request looks for the member in its workspace, so being in one says nothing about another.
- **A plugin:** nothing hands it a password, a secret or this store (rules 3, 32 and 38), except the one that the app chose for it. As everywhere, code in the same process could take more than it is given (FND-05).
- **In development,** a browser sends the cookie to every program on this computer that is asked under the same name, whatever its port, for 30 days. Whoever runs a program there that they do not trust should sign out before.
- **`core.signUpRole` lets in strangers:** whoever has any mailbox gets this role. So it may do only what everybody may do. The guide says so, and shows a role whose condition is "only my own records".
- **Somebody who was removed** stays out with this account (rule 44, RFC 17 rule 11). With a second address they are another person, and get the role. The app cannot tell. The same holds for somebody whose account was deleted. The guide says this too.
- **A stranger who asks for more:** a body with `role` or `workspace` gives `input.invalid` (rule 21). The role comes from the setting alone.
- **A crash** halfway leaves nothing half done: what belongs together is written in one transaction. If the answer of `/.auth/finish` is lost, the user exists, and signs in with the password.

## Not yet

**Before the first release:** a changed address, the list of one's sign-ins, closing them for somebody else, several realms and profiles, a second proof, passkeys, the first person and invitations (S-059), 15 minutes without the database, the second provider (IDN-15), and removing links and sign-ins that have ended.

These add kinds to `sys_link`, columns to `sys_sign_in` and functions to `AuthProvider`. They change no rule here but 1, 6 and 25, and with several realms 44: then it has to say people of which realm become members.

**Signing in through a company** is decided on its own. Nothing here stands in its way: a user needs no password, because that is a table of its own, and whoever proved who they are gets the same sign-in and the same cookie.

## What another library would change

Only rules 18 and 34 to 37, and the pattern of rule 6, and the package `auth-better`. All the rest is ours: users, links, the cookie, who asks, the answers. The hashes in `sys_user_password` are `scrypt` with N 16384, r 16 and p 1, so another library, or `node:crypto` alone, can go on with them.

## What we did not choose, and why

| Instead                                                   | Why not                                                                                                                                         |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| The addresses of the library, behind ours                 | It has more than 20, with answers and errors of its own. Each update could open another one                                                     |
| Links by a plugin for the library                         | A trial showed that it works. But it needs inner parts of the library, two rows for each link, and invitations would need the library as well   |
| The library's own sign-up with `requireEmailVerification` | The password is chosen before the address is proven. S-033.2 wants it the other way round                                                       |
| Asking the library on each request                        | It is slower, moves the end with each use, and the second provider would have to do it too                                                      |
| A general adapter for the library                         | It takes any table and any condition, so nobody could say what it may read                                                                      |
| Making the member with the first request                  | People with an old sign-in would come in as well. But then each request could write, and a removed member would have to be told apart each time |
| The role in `access/`, marked there                       | It stands beside its rights. But the code goes to every server, and there it would let in strangers without anybody deciding it                 |
| An edge for signing in                                    | An edge gets only requests of a member                                                                                                          |
| Our own code for passwords                                | It would be short today. Passkeys and second proofs would follow, and IDN-03 is agreed                                                          |

## How to test it

On both databases, with a function in place of the mail:

- **Signing up:** a free and a taken address, both answers compared whole, headers included. 14 and 15 characters, also 15 of two units each. The link twice, the older of two, one that ended.
- **At the same moment, from two processes:** one link twice, and two links for one address. One works each time, and there is one user. The unique address and the use of the link each keep a second user out alone, so the test breaks both at once to show that it can fail.
- **A stranger's sign-up:** Ben asks for Ana's address, and Ana asks later. Hers works, his does not, and there was no user before.
- **Signing in:** a wrong password and an unknown address compared whole. `Ana@` for `ana@`. A new secret each time, and the old one refused.
- **Two older sign-ins:** the database goes away while the second is ended. Both still count, the link too, and there is no new password.
- **Coming in (rules 42 to 50):** with the role named, a link for signing up, one for a new password, and a sign-in of somebody from before: a member with this role alone, and the next request reads what it may. Without it: no member.
- **(S) Who stays as they are:** an active member with another role, one whose role was taken away, a suspended and a removed one, each with all three ways: the rows of the member and their roles are the same before and after. In a suspended workspace nobody becomes a member, and there is no sign-in.
- **Two browsers at the same moment,** from two processes: one member, one entry in the history, two sign-ins. The entry is of the kind `create`, and whoever listens for new members hears `created` once, and no `updated`.
- **The database goes away** between the member and the sign-in, and between the sign-in and the end: neither is there, and the link still counts.
- **The setting:** `core.owner`, `public`, the role of a plugin, one that is gone, and a good one with `many`: the app does not start. A plugin and a workspace that try to set it.
- **Closing:** signed out through one server, refused by the other with the next request. 30 days, by the time of the database.
- **The database is away:** `system.busy` at each address and for each request with a cookie.
- **Other websites:** each address with `Sec-Fetch-Site: cross-site`, with a foreign `Origin`, with neither.
- **Secrets:** a password, a link and a secret that occur nowhere else are looked for in every table, log, report, error and answer.
- **The library:** each other call of the adapter throws. The two functions make only the five.
- **Reach:** a plugin that requires `core.auth`, one that provides it without being chosen, and each of the four tables named in a collection, a question and a grant.
- **The account of the app** with these rights alone signs somebody up, in and out, and makes them a member. With one of them less, a test fails.
- **From one to many:** Ana signs in as before, is the same member, and her cookie still counts.
- **Production:** each address gives `request.unknown_address`, and a cookie of a sign-in gives `auth.required`.

**Tried so far,** with Better Auth 1.7.30 on Node.js 26.15.1, PostgreSQL 16.16 and MariaDB 11.8.10:

- Links and tables as above, and the two functions of the library over the five calls. All of "Signing up", "At the same moment" (100 times each) and "Signing in" gave what is wanted, on both. Without the unique address and without using up the link, there were two users in 30 of 30 tries.
- Asking to sign up took 3.3 ms with a free address and 3.2 ms with a taken one, as the middle of 200. A wrong password and an unknown address both took 104 ms, the middle of 40, with a store in memory. Who asks took 0.2 to 0.3 ms.
- With 40 sign-ins at once, no pause of the process was longer than 5 ms.

**Not tried:** the addresses over HTTP, the cookie in a browser, a sign-in in separate connections while a hash is computed, MariaDB 12.3 and Galera. The [trial of the library](../spikes/Q-IDN-2-sign-in.md) had passwords on those two.
