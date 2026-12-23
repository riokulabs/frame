# RFC 45: Signing in with a password

Status: accepted

Stories: S-033.2 (in part), S-033.4, S-034.1 (closing one's own), S-034.3 (`basic`), S-034.4 (in part). What is missing stands under "Not yet"

Decisions used: IDN-01 to IDN-05, IDN-07, IDN-15, TEN-03, FND-04, BEH-01

Decisions added or changed: IDN-03 stays ([ADR 7](../decisions/adr/0007-better-auth-for-passwords-and-sign-ins.md))

## Summary

A person gives an address, gets a link, chooses a password, and is signed in. The framework owns the users, the links, the sign-ins and the cookie. A plugin, the **provider**, does only what has to do with the password itself. The first one uses Better Auth.

This is the first part: one realm, passwords, and only in development. Rule 1 keeps it there until the rest is designed.

## Example

`app.config.json` has:

```json
{
  "plugins": ["@scope/auth-better", "@scope/edge-rest"],
  "providers": { "core.auth": "@scope/auth-better" },
  "settings": { "core": { "signUp": true } }
}
```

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

## Rules

### When it is there

1. The addresses of rule 21 exist only in development. In production each of them gives `request.unknown_address`, and no cookie of a sign-in counts. The RFC that adds the list under "Before anybody else can reach it" removes this rule.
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

17. A new password has at least 15 characters, counted as code points, and at most 512 UTF-16 units. Otherwise it is `input.invalid`, which names the field and what is expected, and never the value. When signing in, one with more than 512 gives `auth.failed` without asking the provider.
18. The provider makes and tests the hash. It uses `scrypt`, in the threads of Node.js, so other requests go on meanwhile.

### Signing in and out

19. `/.auth/sign-in` gives the same `auth.failed` for a wrong password and an unknown address. The provider computes a hash in both cases, so that they take equally long.
20. Each success makes a new sign-in with a new secret. If the request brought the cookie of an older one, that one is deleted in the same transaction that makes the new one. That transaction first looks whether the password is still the one that was tested (RFC 51 rule 18). So if the database goes away, a link is not used up and no password is set without a sign-in. `/.auth/sign-out` deletes the row of the cookie that came with it and takes the cookie away. It succeeds also without one. If the cookie comes more than once (RFC 36 rule 22), both do this for all of them in one transaction, and nothing is refused. The server can only take away the cookie that it set itself. One with another `Path` or for a parent address stays in the browser, and other requests are refused until the person deletes it. That can happen in development alone: a browser takes a cookie that begins with `__Host-` only for this host and with `Path=/`, so there is never a second one.

### The addresses

21. `http` answers these itself, all with `POST`. No edge takes part, because no asker and no workspace is known yet:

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
24. These are no actions (BEH-01): there is no workspace, and nobody asks yet. They are the only changes from outside that are none.

### The cookie

25. Its name is `sign-in-<port>` in development, because a browser gives a cookie to all ports of a computer. It has `Path=/`, `HttpOnly`, `SameSite=Lax` and `Max-Age` of 30 days. It has no `Secure`, because there is no `https`. In production it will be `__Host-sign-in` with `Secure` (IDN-05).
26. Its value is the secret alone. It is not signed: it is found by its hash, and cannot be guessed. So signing in needs no key from `core.appKey`.

### Who asks

27. For a cookie of a sign-in, `whoAsks` (RFC 36 rule 22) reads the row by the SHA-256 of its value, with one statement and the time of the database. A row that has not ended gives `{ kind: "user", user }`. Everything else is `auth.required`, the same for each reason.
28. The provider is not asked for this, and nothing is kept for the next request. So a sign-in that was closed on one server is refused with the next request on each (IDN-04).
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
39. The account of the app (RFC 19 rule 52) gets these rights: read and add in all four tables, change in `sys_user_password` and `sys_link`, and delete in `sys_sign_in` and `sys_link`. A user is never deleted by it.
40. When an app goes from one workspace to many, the first `migrate expand` copies the four tables into the control database together with the row of `default`, and deletes the old ones after that (RFC 35 rule 9). The IDs stay, so each member still belongs to their user, and sign-ins go on.
41. `userOf(address)` of `control-plane` gives the ID of a user. Only code of the operator can call it, to make somebody a member. No action, edge or plugin gets it.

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
| `plugin.not_chosen`       | Rule 2, at the start    | Name the plugin under `providers`, or remove it     |
| `plugin.invalid_manifest` | Rule 3, at the start    | Remove the line from `requires`                     |

The codes with `auth.` give 401 or 403 by RFC 36 rule 35. `access.denied` comes before `input.invalid`.

## Security and tenancy

- **Whether somebody has an account** is told by no answer, and by no time (rules 12, 13 and 19). Whoever can read the mailbox sees it.
- **Somebody reads the database:** links and secrets of sign-ins are hashes of values that cannot be guessed. Passwords are slow hashes.
- **An address of somebody else:** signing up with it sends them a mail and does nothing more. Until the limits are there, it can also replace the link that they asked for themselves. Rule 1 keeps strangers away until then.
- **A link that was passed on:** `/.auth/link` shows for whose address it is before anything is chosen. The page of an app has to show it. The guide says so.
- **A secret that was there before:** signing in never uses it again (rule 20).
- **Workspaces:** a sign-in names none. Each request looks for the member in its workspace, so being in one says nothing about another.
- **A plugin:** nothing hands it a password, a secret or this store (rules 3, 32 and 38), except the one that the app chose for it. As everywhere, code in the same process could take more than it is given (FND-05).
- **In development,** a browser sends the cookie to every program on this computer that is asked under the same name, whatever its port, for 30 days. Whoever runs a program there that they do not trust should sign out before.
- **A crash** halfway leaves nothing half done: what belongs together is written in one transaction. If the answer of `/.auth/finish` is lost, the user exists, and signs in with the password.

## Not yet

**Before anybody else can reach it** (this keeps rule 1):

- Counting failures and sign-ups, for an account and for a network address, and how many hashes are computed at the same time
- Counting mails: five links an hour at most (sending is RFC 51)
- The list of common and leaked passwords

**Before the first release:** a changed address, the list of one's sign-ins, closing them for somebody else, several realms and profiles, a second proof, passkeys, the first person and invitations (S-059), 15 minutes without the database, the second provider (IDN-15), and removing links and sign-ins that have ended.

These add kinds to `sys_link`, columns to `sys_sign_in` and functions to `AuthProvider`. They change no rule here but 1, 6 and 25.

**Signing in through a company** is decided on its own. Nothing here stands in its way: a user needs no password, because that is a table of its own, and whoever proved who they are gets the same sign-in and the same cookie.

## What another library would change

Only rules 18 and 34 to 37, and the pattern of rule 6, and the package `auth-better`. All the rest is ours: users, links, the cookie, who asks, the answers. The hashes in `sys_user_password` are `scrypt` with N 16384, r 16 and p 1, so another library, or `node:crypto` alone, can go on with them.

## What we did not choose, and why

| Instead                                                   | Why not                                                                                                                                       |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| The addresses of the library, behind ours                 | It has more than 20, with answers and errors of its own. Each update could open another one                                                   |
| Links by a plugin for the library                         | A trial showed that it works. But it needs inner parts of the library, two rows for each link, and invitations would need the library as well |
| The library's own sign-up with `requireEmailVerification` | The password is chosen before the address is proven. S-033.2 wants it the other way round                                                     |
| Asking the library on each request                        | It is slower, moves the end with each use, and the second provider would have to do it too                                                    |
| A general adapter for the library                         | It takes any table and any condition, so nobody could say what it may read                                                                    |
| An edge for signing in                                    | An edge gets only requests of a member                                                                                                        |
| Our own code for passwords                                | It would be short today. Passkeys and second proofs would follow, and IDN-03 is agreed                                                        |

## How to test it

On both databases, with a function in place of the mail:

- **Signing up:** a free and a taken address, both answers compared whole, headers included. 14 and 15 characters, also 15 of two units each. The link twice, the older of two, one that ended.
- **At the same moment, from two processes:** one link twice, and two links for one address. One works each time, and there is one user. The unique address and the use of the link each keep a second user out alone, so the test breaks both at once to show that it can fail.
- **A stranger's sign-up:** Ben asks for Ana's address, and Ana asks later. Hers works, his does not, and there was no user before.
- **Signing in:** a wrong password and an unknown address compared whole. `Ana@` for `ana@`. A new secret each time, and the old one refused.
- **Two older sign-ins:** the database goes away while the second is ended. Both still count, the link too, and there is no new password.
- **Closing:** signed out through one server, refused by the other with the next request. 30 days, by the time of the database.
- **The database is away:** `system.busy` at each address and for each request with a cookie.
- **Other websites:** each address with `Sec-Fetch-Site: cross-site`, with a foreign `Origin`, with neither.
- **Secrets:** a password, a link and a secret that occur nowhere else are looked for in every table, log, report, error and answer.
- **The library:** each other call of the adapter throws. The two functions make only the five.
- **Reach:** a plugin that requires `core.auth`, one that provides it without being chosen, and each of the four tables named in a collection, a question and a grant.
- **The account of the app** with these rights alone signs somebody up, in and out. With one of them less, a test fails.
- **From one to many:** Ana signs in as before, is the same member, and her cookie still counts.
- **Production:** each address gives `request.unknown_address`, and a cookie of a sign-in gives `auth.required`.

**Tried so far,** with Better Auth 1.7.30 on Node.js 26.15.1, PostgreSQL 16.16 and MariaDB 11.8.10:

- Links and tables as above, and the two functions of the library over the five calls. All of "Signing up", "At the same moment" (100 times each) and "Signing in" gave what is wanted, on both. Without the unique address and without using up the link, there were two users in 30 of 30 tries.
- Asking to sign up took 3.3 ms with a free address and 3.2 ms with a taken one, as the middle of 200. A wrong password and an unknown address both took 104 ms, the middle of 40, with a store in memory. Who asks took 0.2 to 0.3 ms.
- With 40 sign-ins at once, no pause of the process was longer than 5 ms.

**Not tried:** the addresses over HTTP, the cookie in a browser, a sign-in in separate connections while a hash is computed, MariaDB 12.3 and Galera. The [trial of the library](../spikes/Q-IDN-2-sign-in.md) had passwords on those two.

## Changes

- 2026-12-23, after the reviews: the address in the example, rule 20 for a cookie that comes twice, and the cookie in development.
- 2026-12-23, both `hash` columns are text, as every other hash.
- 2026-12-23, rule 20: all older sign-ins end in the transaction of the new one, so `finish`, `signIn` and `signOut` take a list. A cookie that the server did not set stays in the browser.
- 2026-12-23, by RFC 51: sending mail, and a new password. Rules 14, 20, 21, 32 and 34, and "Not yet".
