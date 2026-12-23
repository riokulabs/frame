# RFC 52: Counting tries, and common passwords

Status: accepted

Stories: S-033.2 (failures, sign-ups, mails and common passwords)

Decisions used: IDN-01, IDN-05, TEN-03, OPS-02

Decisions added or changed: none

## Summary

Whoever guesses passwords is stopped after ten tries for one account, and after a hundred from one place. Nobody gets more than five mails of a kind in an hour. A common password is refused. All of it is counted in one table, so it holds over all servers.

With that, signing in opens for production: RFC 45 rule 1 goes.

## Example

Somebody guesses the password of Ana. The eleventh try within 15 minutes gets this, and so would one for an address that has no account:

```
POST /.auth/sign-in    {"address": "ana@example.com", "password": "…"}
429                    {"code": "limit.exceeded", "retry": true, …}
```

Ana signs in from her own browser at the same moment. It was signed in before, so it has a count of its own, and she gets in.

Ben chooses a password:

```
POST /.auth/finish     {"link": "q7Jm…", "password": "passwordpassword"}
422                    {"code": "input.invalid", "fields": ["password"], "message": "This password is too easy to guess. Take another one."}
```

An app for offices, where many people share one network address, raises the numbers:

```json
{ "settings": { "core": { "failuresPerNetwork": 1000, "signUpsPerNetwork": 50 } } }
```

## Rules

### One way to count

1. What is counted stands in the table `sys_try`: one row for each try, with what it is about and when it ends. A limit is reached when that many rows about the same thing have not ended, by the time of the database.
2. These are the counts:

   | Count          | About                               | Lasts      | Most                           |
   | -------------- | ----------------------------------- | ---------- | ------------------------------ |
   | `account`      | The address, with an account or not | 15 minutes | 10                             |
   | `browser`      | A known browser (rule 10)           | 15 minutes | 10                             |
   | `network`      | The sender                          | 15 minutes | `core.failuresPerNetwork`, 100 |
   | `sign-ups`     | The sender                          | 1 hour     | `core.signUpsPerNetwork`, 5    |
   | `sign-up`      | The address                         | 1 hour     | 5                              |
   | `taken`        | The address                         | 1 hour     | 1                              |
   | `new-password` | The address                         | 1 hour     | 5                              |

   The two settings are new, each an `integer` from 1 to 100,000.
3. A try is written first and counted then. So: count, and refuse if the limit is reached. Otherwise add the row, and count again. If there are more rows now than the limit allows, delete the own row and refuse. Each of these statements is saved for itself. Counting alone would let everybody through who asks at the same moment.
4. The sender is that of RFC 47 rules 6 and 7. Of an IPv6 address, only the first 64 bits count, because one person has all the rest.
5. `about` is an HMAC with SHA-256 over the name of the count, a zero byte and the value, in base64url. Its key comes from `core.appKey` through HKDF with the purpose `tries` (RFC 27 rule 25). So the table shows no address and no sender.
6. Once a minute, each process deletes at most 10,000 rows that have ended. No answer waits for that.
7. If the database cannot be asked, nothing is tried: `system.busy` (RFC 45 rule 30).

### Signing in

8. `/.auth/sign-in` counts for `account` and `network`, or, from a browser that is known for this address, for `browser` alone. If one limit is reached, the answer is `limit.exceeded`, and no password is tested. That comes after `input.invalid`, and is the same for an address without an account.
9. If the password is right, the own rows are deleted. Those of earlier failures stay. If the process dies meanwhile, the try counts as a failure.
10. Each success, also that of `/.auth/finish`, gives the browser a second cookie: `__Host-known` in production and `known-<port>` in development, with the attributes of the cookie of the sign-in, for 90 days. Its value is 16 random bytes, the time when it ends, and an HMAC over both and the address, with a key for the purpose `known-browser`. It says that somebody was signed in here with this address. It is no sign-in, and opens nothing.
11. A browser is known for an address if that HMAC is right and the time has not come. `browser` counts by the random bytes. A cookie that is wrong, too old, for another address or there twice counts as none. A browser has one, that of the last person who signed in. Signing out leaves it.

### Mails and signing up

12. `/.auth/sign-up` counts for `sign-ups`. At the limit, the answer is `limit.exceeded`, whatever the address. `access.denied` (RFC 45 rule 4) and `input.invalid` come before it, and are not counted.
13. After that it counts for `sign-up` and for `taken`, whether the address has a user or not. For a free address, `sign-up` decides whether a link is written and a mail is sent, and for one with a user `taken` decides about its mail. At the limit nothing is written, so the last link stays good, and no mail goes out. The answer is the same as always.
14. `/.auth/new-password` counts for `network`, with `limit.exceeded` at the limit, and then for `new-password` as in rule 13.

### Passwords

15. A new password is refused with `input.invalid` if, without regard to small and capital letters, one of these holds:
    - It stands in the list of rule 16.
    - It is one text of at most 8 characters again and again, such as `passwordpassword` or `111111111111111`. The last time may be cut off.
    - It holds the part of the address before the `@`, or the name of the app (`mailName` or `app`), if that has at least 4 characters, and fewer than 8 characters beside it.
16. The list is a file in the package `control-plane`: all passwords with at least 15 characters from the ten million leaked ones that Mark Burnett published, as SecLists (MIT) has them. A script in the repo makes it from there, and the file names the commit. It is read once at the start. Nothing is asked of another service (RFC 31 rule 23).
17. The length comes first (RFC 45 rule 17), then a look whether the link counts and for which address, then this. The link is used only after that, so it still works after a refusal. The message says why, and never repeats the password. A password that somebody has already is not tested.

### Work

18. A process computes at most 3 hashes of passwords at the same time, because Node.js has 4 threads for this and for everything else of the kind. At most 60 more wait. The next one gets `system.busy`, and its own rows of rule 3 are deleted.

### Open for production

19. RFC 45 rule 1 goes, once this and RFC 51 are built. In production, the addresses exist by RFC 45 rule 2, with the cookie of RFC 47 rule 10. In development everything counts too.

## Tables and types

In the database of the directory, beside the tables of RFC 45. On PostgreSQL:

```sql
CREATE TABLE "sys_try" (
  "id"      uuid                    NOT NULL PRIMARY KEY, -- version 7
  "about"   varchar(43) COLLATE "C" NOT NULL,             -- rule 5
  "ends_at" timestamptz(3)          NOT NULL
);
CREATE INDEX ON "sys_try" ("about", "ends_at");
CREATE INDEX ON "sys_try" ("ends_at");
```

The account of the app may read, add and delete in it, and not change. When an app goes from one workspace to many (RFC 45 rule 40), it is not copied.

```ts
// database, functions with a name as in RFC 45 rule 38
countTries(about: string): Promise<number>;
addTry(about: string, seconds: number): Promise<string>; // the ID
removeTry(id: string): Promise<void>;
removeEndedTries(most: number): Promise<number>;

// control-plane
export interface Limit {
  readonly about: string;
  readonly seconds: number;
  readonly most: number;
}
/** Rule 3, for all of them. If one is reached, none of its rows stays. */
export function tryOnce(limits: readonly Limit[]): Promise<{ readonly undo: () => Promise<void> } | "reached">;

// Accounts of RFC 45: `askToSignUp`, `askForNewPassword` and `signIn` also get `from`, and `finish` gives `known` too
export interface From {
  readonly sender: string;
  /** The value of the cookie of rule 10, if there is exactly one. */
  readonly known?: string;
}
```

```
packages/core/database/src/accounts/       tries.ts
packages/core/control-plane/src/accounts/  limits.ts  known.ts  passwords.ts  common-passwords.txt
packages/core/http/src/accounts/           cookie.ts
scripts/                                   common-passwords.ts
```

## Errors

| Code             | When            | What to do                                |
| ---------------- | --------------- | ----------------------------------------- |
| `limit.exceeded` | Rules 8, 12, 14 | Wait, or choose a new password by mail    |
| `input.invalid`  | Rule 15         | Take another password. The field is named |
| `system.busy`    | Rules 7 and 18  | Try again                                 |

`limit.exceeded` has 429 and `retry: true` (RFC 36). It does not say which limit, nor when it ends.

## Security and tenancy

- **Whether somebody has an account:** each address is counted, and refused, in the same way. What rule 13 leaves out is seen only in the mailbox.
- **Keeping somebody out on purpose:** ten wrong passwords every 15 minutes close an account for passwords. Its owner still gets in from a known browser, and with a new password by mail. Whoever also uses up the five mails of an hour keeps a person out who has no known browser. The last link they got stays good.
- **Many at the same moment:** never more than the limit get through. If more ask at once than are allowed, all of them can be refused, also somebody with the right password. They try again.
- **Many network addresses:** the count for the account holds, whatever the sender is. One password for many accounts from many senders is not noticed. Rule 15 is against that.
- **A stolen cookie of rule 10** gives ten more tries in 15 minutes for one address, and nothing else.
- **A sender that is made up** counts only from a proxy that is named (RFC 47 rule 6). If a proxy is not named, everybody shares its count, and RFC 47 rule 9 warns of it.
- **`core.appKey` is replaced:** all counts begin again, and no browser is known.
- **Galera:** a row that another server just added can be missing for a moment, so a few more get through. It is no way around the limit.
- **Workspaces:** these counts belong to none.

## Not yet

- A second proof, with 8 characters in place of 15 (S-034), a changed address, invitations (S-059), and passkeys.
- Limits for other requests (RFC 36 rule 12, step 9). They can use `tryOnce` where a write for each request is not too much.
- Telling an operator that somebody is guessing.

## What we did not choose, and why

| Instead                                        | Why not                                                                                                           |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Counting in the memory of each process         | With four servers, there are four times as many tries, and a new start forgets them                               |
| One row with a number for each thing           | Everybody who guesses waits for its lock. And a number does not know which of ten tries are older than 15 minutes |
| Writing only after a failure                   | In a trial, 40 of 40 tries at the same moment got through                                                         |
| A table of known browsers                      | One more table, to clean up and to copy. The HMAC says the same                                                   |
| Deleting the failures after a success          | A guesser with an account of their own would begin again each time for `network`                                  |
| Asking a service whether a password was leaked | The app would tell somebody else about its users' passwords, even if only a part of a hash                        |
| A picture puzzle after some failures           | It needs a service of somebody else, and shuts people out                                                         |

## How to test it

On both databases:

- **At the limit:** each count of rule 2 with its last try that passes and the first that does not, and again after its time. The time is that of the database.
- **At the same moment:** 40 tries for one account from two processes. At most 10 passwords are tested. The test leaves out the second counting of rule 3 to show that it can fail.
- **With and without an account:** the refusals of sign-in, sign-up and new password compared whole.
- **A known browser:** gets in while the account is closed. With the cookie for another address, one byte changed, one that ended, and two of them: it does not.
- **Senders:** two addresses of one IPv6 network of 64 bits share a count, and two networks do not.
- **Mails:** the fifth and the sixth. After the sixth, the fifth link works. An address with a user: one mail in an hour, and its own five for a new password are untouched.
- **Passwords:** each point of rule 15, just inside and just outside, with capital letters. After a refusal, the link still works. The password is looked for in every answer, log and table.
- **Work:** the 64th hash at once is `system.busy`, and its try does not count.
- **Private things:** no address and no sender in `sys_try`.
- **Production:** the whole way, from signing up to signing out, over a proxy with `https`.

**Tried so far,** on PostgreSQL 16 and MariaDB 11.8, with 40 connections and a pause of 20 ms in place of the hash:

- 60 times 40 tries at the same moment with rule 3: at most 9 got through on PostgreSQL and at most 6 on MariaDB, and at times none. Without writing first, all 40 did, each time. No statement failed.
- One after another: exactly 10 of 15.
- With 300,000 rows, the four statements took 2.1 and 2.2 ms, the middle of 100, and 4.2 and 4.1 ms at most in 99 of them.

**Not tried:** Galera, the cleaning of rule 6, the cookie in a browser, how many passwords the list has, and the limit of 3 hashes.

## Changes to other RFCs

- **RFC 45:** rule 1 goes. Rule 17 names rule 15 here. Rule 39 gets the rights in `sys_try`. "Not yet" is shorter.
- **RFC 47:** rule 12 is done.

## Changes

None.
