# RFC 69: One's own sign-ins

Status: accepted

Stories: S-034.1

Decisions used: IDN-01, BEH-01 (Agreed); IDN-04 (Recommended)

## Summary

Ana left her computer on a train. She opens the app on her phone, sees where she is signed in, and closes the computer. The next click there is refused, on every server. She can also choose a new password while she is signed in, which closes everything else.

## Example

The developer of an app writes only the page. It asks:

```
POST /.auth/sign-ins   {}
200  {"data": {"signIns": [
       {"id": "0197…a1", "browser": "Mozilla/5.0 (iPhone; …) Safari/604.1", "madeAt": "2026-12-27T08:12:44.120Z",
        "usedAt": "2026-12-27T08:12:44.120Z", "endsAt": "2027-01-26T08:12:44.120Z", "isThis": true},
       {"id": "0197…7c", "browser": "Mozilla/5.0 (Windows NT 10.0; …) Firefox/146.0", "madeAt": "2026-12-20T17:03:09.004Z",
        "usedAt": "2026-12-26T21:40:51.733Z", "endsAt": "2027-01-19T17:03:09.004Z", "isThis": false}],
      "more": false}}

POST /.auth/close      {"signIn": "0197…7c"}
200  {"data": {"closed": true}}

POST /.auth/close-all  {"keepThis": true}
200  {"data": {"closed": 1, "tokens": [{"id": "0197…e2", "name": "shop"}]}}

POST /.auth/password   {"password": "a new and longer one"}
200  {"data": {"changed": true}}
```

In NestJS there is nothing of this. One adds a table for sessions, writes to it at each request, and builds four routes. With Better Auth the list and the closing are there. Its list gives the page the token of every session, because closing one asks for it. Here, the page gets an ID that opens nothing.

## In which order it is built

|     | Slice                              | Rules          |
| --- | ---------------------------------- | -------------- |
| A   | The list, closing one, closing all | 1 to 16 and 23 |
| B   | A new password while signed in     | 17 to 22       |

## Rules

### For all four addresses

1. `/.auth/sign-ins`, `/.auth/close`, `/.auth/close-all` and `/.auth/password` are answered as RFC 45 rules 21 to 23 say: with `POST` alone, by `http` itself, and never for a page of another website.
2. They need the cookie of a sign-in that counts. Without one, with one that has ended, or with more than one, the answer is `auth.required`.
3. A request with `Authorization` gets `access.person_only`, whatever stands in it. This comes before rule 2, and no token is looked up.
4. Nobody can name another person. The user is always the one of the cookie.
5. A key in the body that the address does not know is `input.invalid`, as at the other addresses.

### The list

6. It gives the sign-ins of this user that have not ended, by the time of the database. The one that was used last comes first, and of two with the same time the one with the higher ID.
7. It gives 100 at most. `more` says whether there are others.
8. Each has `id`, `browser`, `madeAt`, `usedAt`, `endsAt` and `isThis`, which is `true` for the one of this request alone. Neither the secret nor its hash is there.
9. `id` is made with the sign-in, by chance, and says nothing about the secret. It opens nothing.
10. `browser` is the header `User-Agent` of the request that made the sign-in. Control characters and line breaks become spaces, and 200 characters are kept. Without the header it is `null`. It is text from outside: whoever sends it can write anything there, and a page shows it as text.
11. `usedAt` is right to the hour. If the time that is saved is an hour old, the server writes the new one after the answer, in a transaction of its own, for this sign-in alone. If that fails, nobody hears of it, and the next request tries again. It does not make a sign-in longer (RFC 45 rule 29).

### Closing

12. `/.auth/close` ends the sign-in with this ID, if it is one of this user. For an ID of somebody else, one that has ended and one that nobody has, the answer is the same `data.not_found`. So a wrong ID is never answered with "closed".
13. `/.auth/close-all` ends all sign-ins of this user, and with `keepThis` `true` all but the one of this request. Without `keepThis` it is `input.invalid`: nobody is signed out because of a word that was forgotten. `closed` is how many it ended.
14. If the one of this request is ended, the answer also takes the cookie away, as `/.auth/sign-out` does.
15. Closing needs no fresh proof. From the next request on, the sign-in counts nowhere (RFC 45 rule 28), and an open stream sends nothing that changed later (RFC 68 rule 28).
16. Closing sign-ins stops no token. So `/.auth/close-all` names the tokens of this person that still work, with `id` and `name`, 200 at most, the newest first. An app with many companies cannot know in which ones this person is a member. There, `tokens` is `null`, and the page asks `core.token.list` in the companies that it shows.

### A new password while signed in

17. `/.auth/password` needs a sign-in that was made within the last 10 minutes (RFC 66 rule 1). Otherwise it is `auth.step_up_required`, before the password is looked at. The page then asks for the password that Ana has, sends it to `/.auth/sign-in`, and sends the new one again.
18. The new password has to pass RFC 45 rule 17 and RFC 52 rule 15, and the provider makes its hash in a place of RFC 52 rule 18.
19. One transaction then locks the row of the password, looks once more whether the sign-in of this request still counts, and holds it, saves the new hash, and ends all other sign-ins of this user. If that sign-in was closed meanwhile, it is `auth.required`, and nothing has changed.
20. A sign-in that is just being made with the old password does not outlive this, by RFC 51 rule 18.
21. The answer gives this browser a new cookie of a known browser (RFC 52 rule 10), because the older ones count for nothing with the new password.
22. The person gets the mail `password-changed` (RFC 51 rule 8). If it cannot be sent, the password is changed all the same.

### What has ended

23. Once a minute, each process deletes at most 10,000 sign-ins and 10,000 links that have ended, as RFC 52 rule 6 does with tries. So the text of rule 10 is kept no longer than the sign-in.

## Tables and types

```sql
ALTER TABLE "sys_sign_in"
  ADD "id"      uuid           NOT NULL UNIQUE,  -- version 4
  ADD "browser" varchar(200)   NULL,
  ADD "used_at" timestamptz(3) NOT NULL;         -- at first the same as made_at
CREATE INDEX ON "sys_sign_in" ("ends_at");
CREATE INDEX ON "sys_link" ("ends_at");
```

There is no release yet, so nothing is converted. The account of the app (RFC 45 rule 39) also gets the right to change `used_at` in this table, and no other column.

Each address stands in a file of its own in `http/src/accounts/`, also the six that are there. `Accounts` gets these functions, and each takes the secret of the cookie:

```ts
interface OwnSignIn {
  readonly id: string;
  readonly browser: string | null;
  readonly madeAt: string;
  readonly usedAt: string;
  readonly endsAt: string;
  readonly isThis: boolean;
}
signInsOf(secret: string): Promise<Outcome<{ readonly signIns: readonly OwnSignIn[]; readonly more: boolean }>>;
close(secret: string, id: string): Promise<Outcome<{ readonly wasThis: boolean }>>;
closeAll(secret: string, keepThis: boolean): Promise<Outcome<{ readonly closed: number; readonly tokens: readonly { readonly id: string; readonly name: string }[] | null }>>;
changePassword(secret: string, password: string, from: From): Promise<Outcome<{ readonly known: string; readonly mail: AccountMail }>>;
```

## Errors

No code is new.

| Code                    | When                                  | What the page does                         |
| ----------------------- | ------------------------------------- | ------------------------------------------ |
| `access.person_only`    | Rule 3                                | A program cannot do this                   |
| `auth.required`         | Rules 2 and 19                        | Asks the person to sign in                 |
| `auth.step_up_required` | Rule 17                               | Asks for the password, and sends it again  |
| `input.invalid`         | Rules 5, 13 and 18                    | Shows what is expected                     |
| `data.not_found`        | Rule 12                               | Loads the list again                       |
| `system.busy`           | The database or a place cannot be had | Tries again. Nothing was closed or changed |

If several apply, the first counts: `access.person_only`, `auth.required`, `auth.step_up_required`, `input.invalid`, `data.not_found`.

## Security and tenancy

- **Somebody at Ana's open browser** can see her list and close her sign-ins. That locks her out of nothing, because she can sign in again. They cannot choose a new password after 10 minutes, and within them only if they came right after she signed in. She then gets a mail.
- **A stolen cookie** can do the same, so it can close Ana's own sign-in. She signs in again, and closes all others.
- **Two at the same time:** closing twice gives `data.not_found` the second time. Of two new passwords, one waits for the other in rule 19. The second then finds its sign-in closed, unless both came from the same browser: then the last one counts.
- **A crash halfway** leaves the state before, because each address has one transaction.
- **Companies:** these tables belong to none. Rule 16 reads the tokens of one company, in an app that has only this one.

## What we did not choose, and why

| Not chosen                                        | Its cost                                                                                                                     |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| "Firefox on Windows" in place of the whole text   | A list of browsers that is wrong after some months, or one more package. A page can shorten the text as it likes             |
| The place or the network address of each sign-in  | It helps to recognize one. But it is personal data that the app would have to keep, and a place needs a service from outside |
| The time of the last use at every request         | One more write for each request. An hour is enough to see which one is forgotten                                             |
| A proof before closing                            | Whoever notices a stranger has to be fast. RFC 39 and RFC 66 hold up nobody who takes something away either                  |
| The old password in the body of `/.auth/password` | A second way to test a password, with limits of its own. Signing in again does it already                                    |
| `closed: true` for an ID that nobody has          | Simpler for a page that asks twice. But whoever sent the wrong ID would believe that the computer on the train is closed     |

## How to test it

- **Slice A:** three browsers of one person, over two servers. Close one, all but this one, and all. Each time the next request of each browser says the right thing on both servers.
- The ID of a sign-in of Ben, one that has ended and one that nobody has give the same answer, byte for byte but the number of the request.
- No secret and no hash of one stands in any answer.
- A `User-Agent` with 5,000 characters, a line break and HTML, and none at all.
- `usedAt`: a second request within the hour writes nothing, one after it writes once. A write that fails changes no answer.
- A token at each address, also one that has ended.
- **Slice B:** 11 minutes after signing in, 9 minutes after it, and a sign-in that is closed while the hash is made. A sign-in with the old password at the same moment does not outlive the change.
- Both databases, for rules 6, 11, 13 and 19.

## Left out

Closing sign-ins for somebody else (S-034.2), how long a sign-in lasts (S-034.3), 15 minutes without the database (S-034.4), and a changed address. The names of agents in rule 16 follow with the agents.

## Changes

None yet.
