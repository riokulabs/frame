# RFC 31: A safe start

Status: accepted

Stories: S-057.5, S-057.6

Decisions used: TRU-12, CON-11, CON-16, AUT-01, OPS-01, FND-05

Decisions added or changed: none

## Summary

An app runs in production unless somebody says outside of it that this is a computer for development. In production, it does not start with a missing, short or well-known key, or with an address for people that is not encrypted.

In development, it needs none of this. In return it answers only this computer, and only somebody with the link that it shows in its window. So a test that was put on the internet by mistake opens nothing.

What is risky and sometimes needed is off, until the operator allows it by its name. What was allowed stands in the state as long as it is.

## Example

The key comes from a guide, and the address begins with `http`:

```
2 problems. The app was not started.

security.unsafe_start
  The key in core.appKey stands in our guides, so everybody has it.
  Where: core: appKey
  Fix: make a new one, for example with "openssl rand -base64 48".

security.unsafe_start
  The address for people is not encrypted. Everybody on the way could read a sign-in.
  Where: core: publicUrl
  Fix: let the address begin with https.
```

In development:

```
This app runs in development. It answers only this computer, and only through this link:
  http://localhost:3000/.try/8Jx0…
```

An operator lets the app call one service inside their network. It stands in the state from then on:

```
APP__CORE__ALLOW_INSIDE=["erp.internal:8443"]
```

## Rules

### Production or development

1. The app runs in development if `core.environment` (RFC 26 rule 27) is `development` and the target counts as such by that rule. If neither a host nor a name of a database is set anywhere, the app has no target, and the word alone counts. In every other case it runs in production: `test`, `production` or no word.
2. Another word gives `settings.invalid_value`, and the app does not start (RFC 26 rule 27). The fix names the three words.
3. In `app.config.json`, the word gives `settings.invalid_value`, as RFC 26 says. Otherwise a developer's file would decide what runs on a server.
4. The mode is found out once, when the app is prepared. It is the `AppMode` of RFC 30. If the word is `development` and the target does not count as such, each problem of rule 5 also says that the app runs in production, and which setting is the reason, such as `databaseName`, which comes from another place than the word.

### What stops a start in production

5. After the settings were checked and before any code of a plugin is loaded, `isSafe` looks at rules 6, 7 and 29. All that it finds comes in one run, together with the problems of the settings (RFC 10 rule 40), each as `security.unsafe_start`. One setting gives one problem at most, for the first fault in the order of the rule.
6. `core.appKey` is the secret from which the app makes its keys (RFC 27 rule 25). It is at fault if it is absent, has fewer than 32 bytes, or has `example-` anywhere in it. Docker, for example, keeps the quotation marks of a file with settings, and then the key begins with one. That holds for every app, also one without a collection. Only this rule looks at the length, although the table of settings names it: a short key gives no `settings.invalid_value`.
7. `core.publicUrl` is at fault if it is absent or does not begin with `https://`. It is a new setting: the address at which people reach the app, with a host and perhaps a port, without a name, password, path, question or fragment. Another form gives `settings.invalid_value`.
8. Every key in our guides, examples and templates begins with `example-`, and what follows has fewer than 32 bytes. So it does not start either if somebody takes `example-` away. A test reads them all and fails for one that is different. So no list of known keys has to be kept.
9. No value stands in a problem, also not its length.
10. The command `check --all` (RFC 26) gives the same problems without a start. It is not built yet, so until then only the start gives them.

### In development

11. `core.host` and `core.port` are new settings: where the app listens. By default `127.0.0.1` and `3000`. In this mode, a host other than `127.0.0.1`, `::1` and `localhost` gives `security.unsafe_start`. With each of these three, the app listens at both `127.0.0.1` and `::1` with the port, before it shows the link. If another program has one of the two, the app does not start: `server.cannot_listen` names the address and the port. Otherwise `localhost` could lead to that program, with the secret of the link. Only if the computer has no `::1` at all, `127.0.0.1` is enough, because then nobody can listen there.
12. The key is `core.appKey`, if it is there and rule 6 finds nothing. Otherwise the app makes 32 random bytes, writes them as text in base64url, which has 43 characters, and keeps this text in `.run/app-key`, readable for its owner alone. The text is the key, as it would be in the setting (RFC 27 rule 25). `.run` gets a `.gitignore` of its own with `*`, so the key never goes into Git. So what was encrypted yesterday can be read today. A file that does not hold such a text is replaced. If the file cannot be written or read, the app starts with a key for this process alone, and gives the warning `security.key_not_kept`.
13. At each start, the app makes a link with 32 random bytes and shows it in the window, on standard error. With `start --json` it is an event of its own on standard output, `window.link` (RFC 54 rule 41): that output is the window in another form. The link is in no log. The link has the name `localhost`, whichever of the three `core.host` is. With another of the three in its place it works too, and the cookie then belongs to that name.
14. Whoever opens the link gets a cookie with another 32 random bytes, `HttpOnly` and `SameSite=Strict`, and is led to `/`. There, a `GET` with the cookie gives one line of text with 200, unless an edge has this address: the app runs, and, if `core.signUp` is `true`, that `POST /.auth/sign-up` begins signing up (RFC 45). The name of the cookie has the port, because a browser gives a cookie to all ports of a computer. Link and cookie hold until the process ends, and with `dev` until that ends (RFC 55 rule 25).
15. A request without that cookie, and without a sign-in or a token of this app, is a stranger's. It gets the answer of RFC 30 rule 43, whatever it asks for and wherever it comes from.
16. A request whose `Host` is not one of the three of rule 11, with the port, is a stranger's too, also with the cookie. `Host` is read as in an address: port 80 may be left out, and `::1` stands in brackets. Otherwise a web page could give its own name the address of this computer, and ask as if it were the app.
17. A request with an `Origin` is a stranger's as well, unless that is `http://` with one of the three hosts of rule 11 and the port, or stands in `allowOrigins`. `null` is foreign. So a page at `http://localhost:5173` works once it is named there and asks the app under the same name, `http://localhost:3000`. It still needs the cookie, and a browser sends that only if the link, the page and the app have the same name of the three: for it, `localhost` and `127.0.0.1` are two websites. The window says so below the link if an entry of `allowOrigins` has another name.
18. Link and cookie are compared by their SHA-256 with `timingSafeEqual`.
19. The link opens the door and says nothing of who somebody is. That comes with the design of signing in.

### Risks that are allowed by name

20. These are off, and each has one setting under `core`. It is a list, or `false` by default, and can only come from outside the app, as rule 3:

    | Setting                | Allows                                                                       | An entry                              |
    | ---------------------- | ---------------------------------------------------------------------------- | ------------------------------------- |
    | `allowOrigins`         | Web pages of another address may use the app                                 | `https://shop.example.com`, never `*` |
    | `allowOpenCollections` | A role for everybody may read a collection                                   | The name of a collection              |
    | `allowInside`          | Calls to an address inside a network                                         | A host and a port                     |
    | `allowUnencrypted`     | Calls without `https`, but never a mail with which one can sign in (S-059.5) | A host and a port                     |
    | `allowOpenDescription` | The description of the app can be read without a sign-in                     | `true`                                |

21. An entry in a wrong form, an address in `allowOrigins` that does not begin with `https://` (in development, `http://` with one of the three hosts of rule 11 and a port is taken too), or a collection that is not there, gives `settings.invalid_value`. Whether a collection is there is looked at once the model is made, so not in the same run as rule 5.
22. The design of each of these features asks `isAllowed(name, entry)`, and refuses when it says no. There is no second way to turn one on. In development it says yes to `allowOpenCollections` for each collection, and to no other name without its setting: there the app answers this computer alone, and only with the link of rule 13.
23. The app sends nothing about itself to anybody. So there is no setting for it. A feature that would do so brings its own, off by default.
24. A call that is led on, by an answer of the other side or by a name that leads elsewhere, is a new call for rule 20. The design of calls to the outside applies it to the address that is really used.
25. Each setting of rule 20 that is not off gives the entry `security.allowed` at each start, with its name and the number of entries, and stands in the state as `allowed`, with the entries. The state is for operators alone (RFC 30 rule 42).
26. There is no setting for what rules 6 and 7 stop, for a secret in the log, and for the text of an error in an answer. Such a name gives `settings.unknown` (RFC 10 rule 17).

### Warnings

27. The warnings of RFC 20 rule 47, and that of rule 12 here, are given at each start in both modes. In production they are entries of the log, and the state has their codes. They do not stop the app.
28. The state is not a `problem` because of a warning or an allowed risk.

### A file of a developer on a server

29. In production, `core.signUp` as `true`, and `core.signUpRole` with any value, are each at fault if they come from a file that says `development` itself: `.env`, or the file of `APP_SETTINGS_FILE`. Such a file was written for the computer of a developer and came along, for example into an image. Strangers would get in without anybody having decided it.
    - The word in the file counts, also if a variable has overridden it.
    - A setting from a variable is not at fault, and neither is one from a file without the word or with another one. Many people keep the real settings of their server in `.env`.
    - A run that only changes the tables does not look at this rule. Nobody can sign up in it, and otherwise nobody could set the server up.
    - The problem names the file, and the variable for whoever wants the setting here.
30. Each start in production with `core.signUp` as `true` gives the entry `security.allowed`, with `signUp` as the setting in `values`, and with the role of `core.signUpRole` if there is one. It stands there wherever the setting comes from: `docker run --env-file .env` hands all of a file over as variables, and rule 29 cannot see that.

## Tables and types

No tables.

```ts
// kernel
export interface SafetyProblem {
  readonly code: "security.unsafe_start";
  readonly where: readonly string[];
  readonly message: string;
  readonly fix: string;
}
export type Allowed =
  "allowOrigins" | "allowOpenCollections" | "allowInside" | "allowUnencrypted" | "allowOpenDescription";

export function modeOf(core: CoreValues, from: Origins): { readonly mode: AppMode; readonly because?: string }; // rule 4: the setting that keeps it from being development
export function isSafe(core: CoreValues, mode: AppMode): readonly SafetyProblem[];
export function isAllowed(core: CoreValues, name: Allowed, entry?: string): boolean;
```

`CoreValues` are the settings of RFC 20 rule 28, and `Origins` says for each from which place it came (RFC 26 rule 28). `AppState` of RFC 30 gets `mode`, `warnings`, a list of codes, and `allowed`, with the settings of rule 20 that are not off.

```
packages/core/kernel/src/safety/   mode.ts  is-safe.ts  is-allowed.ts
packages/core/http/src/try-out/    link.ts  is-stranger.ts
```

## Errors

| Code                     | When                     | `fix`                                                                  |
| ------------------------ | ------------------------ | ---------------------------------------------------------------------- |
| `security.unsafe_start`  | Rules 6, 7, 11 and 29    | How to make a key, begin with `https`, or listen only on this computer |
| `security.key_not_kept`  | Rule 12, a warning       | Let the app write to `.run`                                            |
| `server.cannot_listen`   | Rule 11                  | Stop the other program, or choose another port                         |
| `settings.invalid_value` | Rules 2, 3, 7, 20 and 21 | By RFC 10                                                              |

## Security and tenancy

- **A forgotten word** makes the app strict, not open (rule 1).
- **Something in front of the app** that takes the encryption away cannot be seen. The app believes `publicUrl` (S-057, "Limits").
- **A proxy in front of an app in development:** its requests come from this computer. They have no cookie, and mostly another `Host`: rules 15 and 16.
- **Another person on the same computer** can reach the port, and not the link: it stands only in the window, and its name leads to this app alone (rule 11). But a browser gives the cookie to every port of this computer. If the developer opens a page of the other person there, that person has the cookie. They can read `.run/app-key` only with the rights of its owner. A folder that came from somebody else with such a file has a key that they know: it protects only the data of this development app.
- **A plugin** can read the key and the settings (FND-05).
- **Workspaces:** all of this holds for the whole app. No workspace can change it.
- **Two processes in one folder** at the first start: `.run/app-key` is made so that it fails if it exists. The second one reads it.
- **A crash halfway:** the file is written under another name and then linked to its own. So nobody reads half a key.

## Changes to other RFCs

- **RFC 20:** rule 28 names the settings of rules 7, 11 and 20 here. `loadApp` gets `isSafe` and calls it between the settings and the code.
- **RFC 26:** nothing changes. `create` writes no `publicUrl`.
- **RFC 27:** rule 25 there says that an app with a collection needs `appKey` in production. By rule 6 here, every app does, and by rule 12 none in development.
- **RFC 30:** `runApp` takes the mode from here. The state has `mode`, `warnings` and `allowed`.

## What we did not choose, and why

| Alternative                              | Why not                                                                                                            |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Taking `NODE_ENV` as the word            | Everybody knows it. But many tools set it, to `development` too, and then a server would be open because of a tool |
| `test` also counts as development        | Fewer settings for a test server. But others have to reach that one, and it would then have to be open or useless  |
| Only a warning for a known key           | The app would run. But nobody reads a warning, and the key opens every secret                                      |
| A list of the known keys in the program  | It finds keys of other guides as well. But a key that is missing in the list passes without a word                 |
| Trusting each request from this computer | No link. But a proxy and every web page in the browser come from this computer too                                 |
| One setting that allows all risks        | Shorter. But then nobody knows which one was meant, and a new risk would be allowed before it exists               |

## Left out

- Signing in, and the link for the first person (S-059.1). Nothing here makes an account.
- The design of calls to the outside (CON-11), of the server for requests, and of a role for everybody. They use rules 20 to 24.
- Replacing `core.appKey`, and what is lost with it. By what a token is recognized does not come from this key, because tokens go on after it was lost (S-078.4). The design of tokens gives that a key of its own.

## How to test it

| Story   | Rules    | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S-057.5 | 1 to 4   | Each word, none, an unknown one (the app does not start), in each of the four places, with the host of the database from another place, and without any database                                                                                                                                                                                                                                                                                                                                     |
| S-057.5 | 5 to 10  | Both faults and a wrong setting of a plugin: three problems in one run, and a plugin that writes a file when it is loaded wrote none. A key of 31 and 32 bytes, also with characters of several bytes. No output has the key                                                                                                                                                                                                                                                                         |
| S-057.5 | 11 to 18 | A request with the cookie, without, with another `Host`, with a foreign `Origin`, with the cookie of an earlier start. Another program first at `::1`, `127.0.0.1`, `::` and `0.0.0.0`, each with the same port: the app does not start, and shows no link. Port 80 without a port, and `[::1]`. The link with each of the three names, in a browser with a page at another port. `.run/app-key` with 5 bytes, and a folder that cannot be written to. Two processes at the first start have one key |
| S-057.6 | 20 to 26 | Each setting off and on, in `app.config.json`, with `*`, with a collection that is not there. The state and the log after two starts. The three names that do not exist                                                                                                                                                                                                                                                                                                                              |
| S-032.5 | 29, 30   | **(S)** Both settings from `.env` and from the other file, each alone, with the word overridden, closed or set by a variable, in a file without the word or with `production`, and for changing the tables. The entry with the role                                                                                                                                                                                                                                                                  |
| S-057.6 | 27, 28   | Encrypted and not, on this computer and another one                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

**Tried so far:** rule 11 with Node.js 26.15.1 on Linux. An app that has both addresses keeps every other program from the port, also one that wants all addresses. If one is taken, it gets `EADDRINUSE` for it. Not tried on macOS and Windows.

## Changes

- 2026-12-23, rule 12: the key for development is a text. As raw bytes, it would have lost much of itself when it is read as UTF-8.
- 2026-12-23, rule 14: `/` says that the app runs. Whoever opened the link saw an error, although everything was right.
- 2026-12-24, by RFC 54, rule 13: the link in the output for programs.
- 2026-12-24, rule 22: `isAllowed` in development.
- 2026-12-24, by RFC 55, rule 14: how long the link holds with `dev`.
- 2026-12-26, rules 29 and 30: signing up that is open only because of a file of a developer. A new app lets in whoever signs up, and its `.env` could have come along into an image.
