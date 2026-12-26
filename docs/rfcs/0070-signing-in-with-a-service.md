# RFC 70: Signing in with Google and other services

Status: accepted

Stories: S-095.1 to S-095.4, without a second proof

Decisions used: IDN-01, IDN-02, IDN-03, BEH-01 (Agreed); IDN-04, IDN-09 (Recommended)

## Summary

Ana has an account at Google and wants no new password. The developer names `google` in the configuration and puts a button on the page. The framework does the way there and back, and decides into which account she gets. The word of a service alone never opens an account that is there already.

## Example

`app.config.json` names the services, and `.env` has what Google gave the developer:

```json
{ "settings": { "core": { "signInWith": ["google"] } } }
```

```
APP__AUTH_BETTER__GOOGLE_ID=1234.apps.googleusercontent.com
APP__AUTH_BETTER__GOOGLE_SECRET=env:GOOGLE_SECRET
```

At Google, the developer enters the way back: `https://camp.example/.auth/back/google`. The page has:

```js
googleButton.onclick = async () => {
  const answer = await fetch("/.auth/with", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ service: "google", next: "/bookings" }),
  });
  location.href = (await answer.json()).data.url;
};
```

Ana says yes at Google, and is at `/bookings`, signed in. If it does not work, she is there too, with the reason in the address: `/bookings?error=auth.sign_in_first`.

In NestJS this is Passport with one strategy for each service. The table of accounts, the check whether an address is taken, and the question who may connect to whom are one's own code. Forgetting the last one lets a stranger in.

## In which order it is built

|     | Slice                                                                  | Rules    |
| --- | ---------------------------------------------------------------------- | -------- |
| A   | The plugin asks Google and GitHub, against a service made for the test | 1 to 9   |
| B   | The way there and back, a new account, and the next time               | 10 to 26 |
| C   | Connecting, the list, taking away, and the proof by mail               | 27 to 41 |

## Rules

### Which services

1. `core.signInWith` is a new setting: a list of names, by default empty. Only the operator gives it, and no company can change it.
2. The provider of `core.auth` says which services it knows, and which of its settings each one needs. A name that it does not know, or that stands there twice, gives `settings.invalid_value`. A setting that is missing gives `settings.missing`, which names it. In both cases the app does not start.
3. `auth-better` knows `google` and `github`. Each has the settings `<name>Id` and `<name>Secret`, and the second is a secret. They are looked for only if the service is named.
4. **The provider does two things for a service, and nothing else:** it makes the address to which the browser goes, and it finds out who came back. It gets no store. Accounts and sign-ins are made by the framework.
5. For that, `auth-better` uses the functions of `better-auth/social-providers`: `createAuthorizationURL`, `validateAuthorizationCode`, `getUserInfo`, and for Google `verifyGoogleIdToken`. The pages, tables and cookies of the library take no part.
6. It asks for the account, the address and the name, and for no right that was given earlier. What the service gives for later requests is dropped when the answer was read. It stands in no table and no log.
7. Who came back is `account`, the ID there, as a text of at most 255 characters; `address`, or nothing; `isChecked`, `true` only if the service says itself that it checked this address; and `name`, or nothing.
8. For Google, the signature, the issuer, the receiver and the age of the answer are checked. For GitHub, the address and whether it was checked come from the list of addresses there.
9. The framework waits 10 seconds for a service. After that, and when it cannot be reached or answers with an error of its own, it is `auth.provider_not_ready`. If it refuses the code, it is `auth.failed`. The texts of a service go to no log and no answer. A process asks at most 50 at the same time, and one more is `system.busy`.

### The way there

10. `/.auth/with` takes `service` and `next`, under RFC 45 rules 21 to 23, and gives `url`. It asks nobody outside.
11. A service that is not in `core.signInWith` gives `request.unknown_address`, here and on the way back. So does a request on another host than that of `core.publicUrl`: a service knows only one way back. In development, that address begins with `http://localhost:<port>`.
12. `next` begins with `/`, and is a page of this app: read as an address relative to `core.publicUrl`, it has the same origin. It has no control characters and no `\`, is not below `/.auth/`, and has at most 2,000 characters. Otherwise it is `input.invalid`, and nobody is sent anywhere.
13. Each start gets a `state` and a `verifier`, 32 random bytes each. The service gets the state, and the SHA-256 of the verifier (PKCE).
14. **The start is kept in a cookie,** `__Host-service` in production and `service-<port>` in development, with the attributes of the cookie of a sign-in, for 10 minutes. It has the service, both values, `next`, the end, and for rule 27 the sign-in. It is encrypted with AES-256-GCM, and its key comes from `core.appKey` for the purpose `service`. So nobody can read or change it, and nothing is saved for somebody who never comes back.
15. A second start in the same browser replaces the first one.

### The way back

16. `/.auth/back/<service>` is answered by `http` with `GET`. It is the only address below `/.auth/` that a link from another website may open, so step 5 of RFC 36 rule 12 is not asked for it.
17. It counts only if the cookie is there once, can be read, has not ended, is for this service, and has the `state` that stands in the address. Otherwise it is `auth.failed`, and the service is not asked.
18. Then it counts for `network` (RFC 52 rule 2), and the `state` for the new count `service`: 1 within 10 minutes. So an answer is used once, also if two arrive at the same moment. Who came in gets the place of `network` back (RFC 52 rule 9).
19. Only then the service is asked, before any transaction.
20. **The answer is always 303 to `next`,** and ends the cookie. If it failed, `next` has the code as `error` in its query, in place of one that is there. If the cookie could not be read, it goes to `/`. The answer has `Referrer-Policy: no-referrer`, so the page after it hears nothing of the code of the service.

### Which account

21. **The account at the service is connected here:** Ana is signed in to that user. The address at the service does not matter, and the one here does not change.
22. **It is not, and its address has a user here:** nobody is signed in, and it is `auth.sign_in_first`. The answer does not say which ways this user has. Rule 30 says how it goes on.
23. **It is not, and `core.signUp` is `false`:** `access.denied`.
24. **It is not, and the service gives no address, one that it did not check, or one that does not fit RFC 45 rule 6:** `auth.address_not_checked`. The page then sends the person to `/.auth/sign-up`, which proves an address by a mail. This also counts before rules 22 and 23, so nobody learns through an unchecked address whether somebody has an account.
25. **It is not, and nobody has the address:** one transaction makes the user, connects the account, and signs the person in, as RFC 45 rules 44 to 47 say. It counts for `sign-ups` (RFC 52 rule 12). If somebody took the address or the account at the same moment, all of this is looked at once more.
26. If the transaction makes a member, that member gets the name from the service. Control characters and line breaks become spaces, and 200 characters are kept.

### Connecting and taking away

27. `/.auth/connect` takes `service` and `next` like `/.auth/with`, for somebody who is signed in. On the way back, the sign-in of the start has to count still. The account at the service is then connected to its user, whatever address it has there.
28. If it is connected to somebody else, or this user has another account of this service, it is `auth.already_connected`. The answer does not say which.
29. `/.auth/disconnect` takes `service`. If the user has no other way in, it is `auth.no_other_way`. A way in is a password, or a service that is turned on. If the service is not connected, it is `data.not_found`.
30. After `auth.sign_in_first`, the cookie of rule 14 is replaced by one that has the service, the account and its address, for 10 minutes. If the person then signs in at `/.auth/sign-in` with `"connect": true` and gets into the user with this address, the account is connected in the same transaction, and the answer has `connected: true`. Without `connect`, nothing is connected and the cookie ends. So the page has to ask, and somebody who used this browser before Ana connects nothing behind her back.
31. `/.auth/ways` gives `address`, `password` as `true` or `false`, and `services`: for each one `service`, `address` there or `null`, `connectedAt` and `on`. `on` is `false` while the service is turned off.
32. Rules 27, 29 and 31 are for persons alone, as RFC 69 rules 2 to 4 say.
33. Connecting and taking away end all other sign-ins of the user, and the address of the user gets the mail `ways-changed`. This includes rule 30.
34. If a service is turned off, what is connected stays, and sign-ins go on until they end.

### The fresh proof

35. **Coming in through a service is no fresh proof.** So `proven` (RFC 66 rule 1) is `true` only if the sign-in was made with a password or by rule 37. `sys_sign_in` says how each one was made.
36. `/.auth/connect` and `/.auth/disconnect` need the fresh proof. Otherwise it is `auth.step_up_required`.
37. Somebody without a password proves it by mail: `/.auth/prove` sends a link of the new kind `proof` to the address of the user, for 1 hour, under the limits of `new-password`. `/.auth/finish` takes this link without the key `password`, and only with the cookie of a sign-in of the same user. It makes a new sign-in, which is proven, and ends that one. In any other browser it is `auth.failed`, and the link stays. For somebody with a password, `/.auth/prove` gives `auth.step_up_required`.
38. With a fresh proof, `/.auth/password` (RFC 69) also gives a first password to somebody who has none. If two do this at the same moment, one is repeated and counts as the later one.
39. **A new password through a mail** (RFC 51 rule 17) also takes every service away from the user, in the same transaction. Whoever got into the account through a service is out.

### When something is missing

40. If the database cannot be asked, it is `system.busy`, and nobody is signed in.
41. If several apply on the way back, this order counts: rule 17, the counts of rule 18, rule 9, then 21, 24, 22, 23, 25.

## Tables and types

```sql
CREATE TABLE "sys_user_service" (
  "service" varchar(40) COLLATE "C"  NOT NULL,
  "account" varchar(255) COLLATE "C" NOT NULL,        -- the ID there
  "user_id" uuid                     NOT NULL REFERENCES "sys_user" ("id"),
  "address" varchar(254) COLLATE "C" NULL,            -- there, at the last time
  "made_at" timestamptz(3)           NOT NULL,
  PRIMARY KEY ("service", "account"),
  UNIQUE ("user_id", "service")
);
ALTER TABLE "sys_sign_in" ADD "way" varchar(20) COLLATE "C" NOT NULL;  -- 'password', 'service' or 'proof'
```

The table stands beside `sys_user` and moves with it (RFC 45 rules 38 to 40). The account of the app may read, add, change `address` and delete there.

`AuthProvider` gets three functions. A provider without them knows no service:

```ts
interface AuthProvider {
  services?(ctx: PluginContext, call: object): Promise<readonly ServiceNeeds[]>;
  addressOf?(ctx: PluginContext, call: ServiceStart): Promise<string>;
  whoCame?(ctx: PluginContext, call: ServiceAnswer): Promise<WhoCame | undefined>; // `undefined`: the service refused the code.
}
interface ServiceNeeds {
  readonly service: string;
  /** The names of settings that have no value. */
  readonly missing: readonly string[];
}
interface ServiceStart {
  readonly service: string;
  readonly state: string;
  readonly verifier: string;
  readonly back: string;
}
interface ServiceAnswer extends Omit<ServiceStart, "state"> {
  readonly code: string;
}
interface WhoCame {
  readonly account: string;
  readonly address?: string;
  readonly isChecked: boolean;
  readonly name?: string;
}
```

## Errors

| Code                       | When               | What the page says                                     |
| -------------------------- | ------------------ | ------------------------------------------------------ |
| `auth.sign_in_first`       | Rule 22            | Sign in as before. Do you want to connect Google then? |
| `auth.address_not_checked` | Rule 24            | Sign up with your address                              |
| `auth.already_connected`   | Rule 28            | This account at Google belongs to another account here |
| `auth.no_other_way`        | Rule 29            | Choose a password first                                |
| `auth.provider_not_ready`  | Rule 9             | Google does not answer. Try again, or use another way  |
| `auth.failed`              | Rules 9, 17 and 37 | It did not work. Try again                             |
| `auth.step_up_required`    | Rules 36 and 37    | Prove again who you are                                |

The first five are new. `access.denied`, `limit.exceeded`, `input.invalid`, `request.unknown_address`, `data.not_found` and `system.busy` are used as before.

## Security and tenancy

- **An answer that was made up, meant for another app, or begun in another browser:** the cookie is missing or has another state (rule 17). A code that was stolen on the way is worth nothing without the verifier.
- **Eve has an account at Google with an address that was Ana's:** she gets `auth.sign_in_first` and no further.
- **Eve made an account here with Ana's address through a service:** Ana chooses a new password by mail, and Eve's service and sign-ins are gone (rule 39).
- **A service that lies** can open the accounts that are connected to it, and make new ones. It reaches no other. A second proof of one's own will stop the first.
- **Two of the same person at the same moment:** the keys of the table let one account through, and the other request finds it (rule 25).
- **A crash** after the service was asked: the code is used, and the person begins again.
- **Companies** play no part. Whoever was suspended stays so (RFC 45 rule 44).

## What we did not choose, and why

| Not chosen                                        | Its cost                                                                                                                          |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| The handler of Better Auth with its own tables    | Its users, sessions and cookies beside ours, and two places that decide who gets in                                               |
| A package of its own, such as `openid-client`     | Good and well kept. But GitHub does not speak that standard, and we have the functions for both                                   |
| A link to `/.auth/with/google` in place of `POST` | No script on the page. But then every website can start it, and it would be the only address there that does something at a `GET` |
| A table for starts                                | Everybody can fill it without an account                                                                                          |
| Connecting by itself when the address is the same | What most libraries offer. Whoever has an old address of Ana at a service would be in                                             |

## How to test it

- **Slice A:** against a small service in the test, which is reached through `fetch`. A wrong signature, a wrong receiver, an answer that is too old, an address that was not checked, 11 seconds of silence.
- **Slice B:** each part of rule 17 broken by itself. The same answer twice, one after the other and at the same moment. Each case of rules 21 to 25, and two new persons with one address at the same moment, 50 times.
- `next`: `//evil.example`, `/\evil.example`, `/%0d%0a`, `https:`, an address of 2,001 characters, and one with `?error=` and a `#`.
- **Slice C:** Eve's case with and without `connect`. The last way in, also if the other one is turned off. A proof by mail opened in another browser.
- After each case: the number of users, accounts and sign-ins, and that no code, verifier or secret stands in the log.
- With the real Google and GitHub once, by a person, before the first release.

## Left out

- A second proof (S-034.3), which comes with its own design. Until then no app can require one.
- Coming in through a service on the host of a company, and with the link of an invitation. Whoever is invited chooses a password and connects a service after that.
- The other services that the library knows. Each needs two settings, one line and a test. Apple also answers with a `POST` from its page, which rule 16 does not take.

## Changes

None yet.
