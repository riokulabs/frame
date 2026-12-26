# RFC 48: Calls to other servers

Status: accepted

Stories: S-071.1 to S-071.5; the guard of S-048.2 and S-057.6

Decisions used: DAT-07, FND-05, FND-06, CON-16 (Agreed); CON-11, TRU-01, TRU-12 (Recommended)

Decisions added or changed: none

## Summary

An app names each server that it wants to ask, and its code calls it by that name. The operator gives the address and the secret. A before hook can ask, and a job can tell. Everywhere else a transaction is open, or nobody waits, and a call is refused.

Each call goes through one **guard**. It connects only to an address that it has checked, proves the name of the other side, follows no redirect, and ends after a fixed time.

## Example

In `app.config.json`:

```json
{ "servers": { "shop": { "secret": { "header": "authorization", "before": "Bearer " } } } }
```

The operator sets two variables:

```
APP__APP__SHOP_ADDRESS=https://shop.example.com/api
APP__APP__SHOP_SECRET=env:SHOP_TOKEN
```

A hook in `hooks/` asks whether there is such an order:

```ts
export const orderExists = defineHook("app.order-exists", {
  on: "ticket.create",
  at: "before",
  servers: ["shop"],
  async run(ctx, { input }) {
    const answer = await ctx.call("shop", { path: "/orders/{order}", values: { order: input.order } });
    if (answer.status === 404) refuse("The shop does not know this order.");
  },
});
```

A job in `jobs/` tells the shop to give the money back:

```ts
export const refund = job("ticket.refund", {
  input: { order: string({ required: true }) },
  servers: ["shop"],
  async run({ input, call, job }) {
    const answer = await call("shop", {
      method: "POST",
      path: "/orders/{order}/refund",
      values: { order: input.order },
      headers: { "idempotency-key": job.id },
    });
    if (answer.status >= 500) throw new Error("The shop had a fault."); // the job is tried again
  },
});
```

If the job is tried again, the shop sees the same key and gives the money back once.

## Rules

### Naming a server

1. `servers` in `app.config.json` names the servers of the app, and `servers` in the manifest those of a plugin. It is plain data, so `check` shows it before any code runs. The lock file shows the list of each plugin, with its manifest. That of the app is reviewed in `app.config.json` itself. RFC 9 rules 5 and 39 get this name. It takes the place of `uses.hosts` in RFC 5.
2. A name matches `^[a-z][a-zA-Z0-9]*$` and has at most 30 characters. There are at most 50 in each list. An entry has these parts, and each may be absent:

   | Part       | What it is                                                                                                                       |
   | ---------- | -------------------------------------------------------------------------------------------------------------------------------- |
   | `address`  | The address, if the operator gives none. For a plugin whose server is always the same                                            |
   | `secret`   | `{ "header": "authorization", "before": "Bearer " }`: in which header it goes, and what stands before it. `before` may be absent |
   | `seconds`  | How long a call may take: a whole number from 1 to 60, by default 10                                                             |
   | `required` | `true`: the app does not start without the address, and the secret if there is one                                               |

3. Another form gives `app.invalid_config`, for a plugin `plugin.invalid_manifest`. So does a header of rule 14 in `secret`.
4. Each server has the setting `<name>Address`, a text, and with `secret` also `<name>Secret`, a secret. Their key is that of the plugin, or `app` for the app. All of RFC 10 holds for them. A setting of the plugin with the same name breaks rule 3.
5. An address is `https://` or `http://`, a host, perhaps a port and a path. A user name, a `?` or a `#` in it gives `settings.invalid_value` at the start.
6. `ctx.settings` does not know these settings: `get` throws `plugin.undeclared_setting`. The code needs neither, and so cannot log them.

### Where a call is possible

7. `ctx.call(name, request)` exists in the code of actions, hooks and jobs, and in a service that one of them calls. The names are those of the app in its own code, and those of the plugin in that of a plugin. A service gets its `ctx.call` from whoever called it, as it gets its `data` (RFC 23 rule 53). So it can call where its caller can, and nowhere else. If no action, hook or job called it, such as at the start of a plugin, it is `call.not_here`.
8. A before hook and a job list in `servers` what they call. A name in this list that nobody described gives `call.unknown_server` at the start and in `check`. A call to a name that is not in the list fails with the same code. A service needs no list: it can call each server of its own plugin.
9. A call goes out from a job, and from a before hook of the action that was started first. A before hook of an action that another one calls gets `call.not_here`, because records are locked by then. RFC 23 rule 24 says what follows.
10. In the code of an action, an inside hook or a change hook, a call fails with `call.not_here`. The whole action then fails with this code, also if the code catches it (RFC 23 rule 29). It is a mistake of the code, so the caller gets a number, as in RFC 23 rule 34.
11. In a dry run, each call fails with `call.dry_run`.
12. Commands, the start of a plugin and an edge have no `ctx.call`. An edge gives requests to actions, and nobody needed the others so far.

### The request

13. `method` is `GET`, `POST`, `PUT`, `PATCH`, `DELETE` or `HEAD`, by default `GET`. `query` is an object of texts, numbers and booleans, or lists of them. `json` is any plain value, and sets `content-type`. `body` is a text or bytes. Both together are a mistake.
14. `headers` cannot have the header of the secret, `host`, `connection`, `content-length`, `transfer-encoding`, `upgrade`, `expect`, `te`, `trailer`, `accept-encoding`, or one that begins with `proxy-`.
15. `path` begins with `/` and goes behind the path of the address. One `/` at the end of the address is left out first, so `https://shop.example.com/api` and `https://shop.example.com/api/` both give `/api/orders/17`. An address without a path gives `/orders/17`. `{order}` in it is replaced by `values.order`, a text or a number, with each character encoded that is not a letter, a digit, `-`, `_`, `.` or `~`.
16. A value that is empty, `.` or `..` gives `address.not_allowed`. So does a path in which such a part stands, also written with `%2e`, and one with `\`, `?` or `#`. Encoding does not help against `..`: `%2e%2e` is read as `..`. A path may be `/` alone, and may end with one `/`. Every other empty part is refused.
17. What else is wrong with a request is a mistake of the code, and throws a `TypeError`: an unknown part, a place in the path without a value, or a header that Node.js does not take. Its text names the part and never the value.

### The guard

18. The guard asks the system for all addresses of the host, once for each call. If one of them is inside a network, the call fails with `address.not_allowed`. It then connects to one of the addresses that it checked, and the name is not asked for again. A host that is a number is checked in the same way, without asking.
19. **Inside** are the networks that the registries of IANA keep from the public internet:
    - IPv4: `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.0.0.0/24`, `192.0.2.0/24`, `192.88.99.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `198.51.100.0/24`, `203.0.113.0/24`, `224.0.0.0/3`; and `168.63.129.16`, at which one cloud answers its own machines
    - IPv6: everything outside of `2000::/3`; and `2001::/23`, `2001:db8::/32`, `2002::/16`, `3fff::/20`
    - An address of IPv4 in `::ffff:0:0/96` or `64:ff9b::/96` counts as that address of IPv4
20. An address inside is allowed if `isAllowed("allowInside", "<host>:<port>")` says yes (RFC 31 rule 22), and one with `http://` only if `isAllowed("allowUnencrypted", …)` does. The port is written also if it is the usual one. Both are asked at each call.
21. That yes counts only for an address from the operator or from rule 2. For one that a workspace set, the answer is always no.
22. The other side proves its name with a certificate, and the guard says so to Node.js itself. Otherwise `NODE_TLS_REJECT_UNAUTHORIZED=0` in the environment would switch it off. An authority of the operator's own is given with `NODE_EXTRA_CA_CERTS`.
23. Until the name is proven, nothing of the request is sent.
24. Each call has a connection of its own, which is closed at the end. So none is shared by two workspaces, and none is used that the other side has just closed.
25. A redirect is not followed. The code gets it like every other answer.
26. Variables for a proxy have no effect.

### The answer

27. The code gets `status`, `headers` with lowercase names, `bytes`, `text()` and `json()`. An answer with 404 or 500 is an answer, and no error.
28. The call is over when the whole answer is there. The time of rule 2 counts for all of it, from looking up the name to the last byte.
29. An answer may have 5,000,000 bytes, counted while reading and unpacked. The guard asks for `gzip` and unpacks it. Another packing is `unreadable`.
30. Otherwise the call fails with `call.failed`. The error has `server` and `reason`:

    | `reason`      | When                                                    | Was it sent? |
    | ------------- | ------------------------------------------------------- | ------------ |
    | `unreachable` | The name is unknown, or there is no connection          | No           |
    | `not_proven`  | Rule 22                                                 | No           |
    | `too_slow`    | Rule 28                                                 | Perhaps      |
    | `broken_off`  | The connection ended too early, or what came is no HTTP | Perhaps      |
    | `too_large`   | Rule 29                                                 | Yes          |
    | `unreadable`  | Rule 29, or `json()` on something that is no JSON       | Yes          |

31. The error has no other text. The message of `JSON.parse` would show the beginning of the answer.
32. The framework never repeats a call.
33. When the hook or the job ends or runs out of time, its calls are broken off.

### What is missing, and in which order

34. If the address is missing, or `secret` is described and has no value, the call fails with `settings.not_set_up`. So does a secret with a character that no header takes.
35. If several rules refuse, the first of these counts: `call.unknown_server`, `call.not_here`, `call.dry_run`, `call.no_answer_given`, `app.moved_or_copied`, `settings.not_set_up`, `address.not_allowed`, `call.failed`. A `TypeError` of rule 17 comes before all. `app.moved_or_copied` comes with the design of S-086.

### What is seen

36. Each call that got as far as rule 34 gives the log entry `call.ended`: `server`, `ms`, and `status` or `reason`, which for a refusal is the code. It is `info`, and `warn` without an answer. The entry has `plugin` if the server is that of a plugin. The path, a header and the address are never there.
37. `check` lists each server with its owner, and the hooks and jobs that name it.

### In a test

38. The kit of RFC 33 puts itself in the place of the guard. `app.server("shop").answer("GET /orders/17", { status: 200, json: { … } })` says what comes back, for this server of the app or, as `"csat.shop"`, of a plugin. The path is the finished one, without the query.
39. `app.server("shop").requests` lists what would have been sent, in order, with method, path, query, headers and body. The secret stands there as `[secret]`, also if there is none.
40. Without a fitting answer, the call fails with `call.no_answer_given`. Its text names the server, the method and the path. The test needs neither an address nor a secret.

## Tables and types

No tables. In `contracts`, passed on by `sdk`:

```ts
export interface CallRequest {
  readonly method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD";
  readonly path: string;
  readonly values?: Readonly<Record<string, string | number>>;
  readonly query?: Readonly<Record<string, QueryValue | readonly QueryValue[]>>;
  readonly headers?: Readonly<Record<string, string>>;
  readonly json?: unknown;
  readonly body?: string | Uint8Array;
}
export type QueryValue = string | number | boolean;
export interface CallAnswer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | readonly string[]>>;
  readonly bytes: Uint8Array;
  text(): string;
  json(): unknown;
}
export type CallReason = "unreachable" | "not_proven" | "too_slow" | "broken_off" | "too_large" | "unreadable";
export type CallCode =
  | "call.unknown_server"
  | "call.not_here"
  | "call.dry_run"
  | "call.no_answer_given"
  | "address.not_allowed"
  | "settings.not_set_up"
  | "call.failed";
export class CallError extends Error {
  readonly code: CallCode;
  readonly server: string;
  readonly reason?: CallReason; // only with `call.failed`
}
export interface ServerDescription {
  readonly address?: string;
  readonly secret?: { readonly header: string; readonly before?: string };
  readonly seconds?: number;
  readonly required?: boolean;
}
// ActionContext, BeforeContext, JobContext and PluginContext get:
//   call(server: string, request: CallRequest): Promise<CallAnswer>;
```

In a new package `calls`, which knows only `contracts`:

```ts
export type Send = (server: KnownServer, request: CallRequest, signal: AbortSignal) => Promise<CallAnswer>;
export interface KnownServer extends ServerDescription {
  readonly name: string;
  readonly owner: string; // the key of the plugin, or `app`
  readonly value?: { readonly address: string; readonly secret?: Secret; readonly from: "operator" | "workspace" };
}
export function makeSend(options: {
  readonly isAllowed: (name: "allowInside" | "allowUnencrypted", entry: string) => boolean;
  readonly report: (entry: CallReport) => void;
  readonly lookup?: typeof import("node:dns").lookup; // for tests
}): Send;
export function isInside(address: string): boolean;
```

```
packages/core/calls/src/   describe.ts  request-url.ts  inside.ts  connect.ts  read-answer.ts  send.ts
packages/core/contracts/src/   call.ts
```

Rules 7 to 11 are in `actions` and `jobs`, and rules 38 to 40 in `testing`.

## Errors

| Code                   | When             | What to do                                                                  |
| ---------------------- | ---------------- | --------------------------------------------------------------------------- |
| `call.unknown_server`  | Rule 8           | Describe the server, or name it in `servers` of the hook or job             |
| `call.not_here`        | Rules 9 and 10   | Ask in a before hook of the action that is started first, and tell in a job |
| `call.dry_run`         | Rule 11          | Catch it, and answer without the other server                               |
| `call.no_answer_given` | Rule 40          | Say in the test what the server answers                                     |
| `settings.not_set_up`  | Rule 34          | The operator sets the address and the secret                                |
| `address.not_allowed`  | Rules 16, 18, 20 | Correct the value or the address, or allow it by name                       |
| `call.failed`          | Rule 30          | See `reason`                                                                |

Only `call.not_here` of rule 10 reaches the caller of an action. The others reach the code, and a hook or job that does not catch them fails as always.

## Security and tenancy

- **A way into the network:** rules 16 to 21. The guard connects to the address that it checked, so a name that changes in between leads nowhere else.
- **A workspace and its own shop:** `ctx.settings` of RFC 10 rule 48 gives address and secret together, at one moment. How a workspace sets them comes with S-048. Rule 21 already holds then.
- **The secret** is in no place that the code can read, goes to one address only, and is sent only after rule 23.
- **Twice:** rule 32, and `job.id` as in the example. Two calls at the same moment share nothing.
- **What this does not stop:** code that calls by another way (FND-05), and a server that reads `%2F` in a part as `/`. The network should block the way inside too.
- **Slow names:** Node.js looks names up in the same few threads in which it computes passwords. Many calls to names that nobody answers make signing in slower.

## What we did not choose, and why

| Not chosen                                | Why                                                                                                                                                                                |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fetch` of Node.js                        | It follows redirects by itself unless told not to, and takes a check of the address only through a package of its own (`undici`)                                                   |
| Checking the name first, and then calling | The name is looked up a second time and can lead inside by then                                                                                                                    |
| `defineServer` in code                    | Settings are checked before any code runs, and the review of a plugin would not show its servers                                                                                   |
| Keeping connections open                  | Each call takes one or two round trips more without it. But a connection that the other side has just closed gives failures that nobody can tell from real ones. It can come later |
| Giving the code the secret                | It would end up in a log. A server that wants a signature needs a plugin with a setting of its own                                                                                 |
| Repeating by itself                       | The other side may have done it                                                                                                                                                    |

## Not decided here

- Mail and other ways than HTTP. They use `isInside` and rule 18 with a connection of their own.
- Receivers of events (S-060), and signing in with an account of a company.
- A limit on calls at the same moment, and a pause after many failures.

## Changes to other RFCs

- **RFC 5:** `servers` in place of `uses.hosts`.
- **RFC 9:** rules 5 and 39 get `servers`.
- **RFC 10:** the key `app` in `settings`, for the servers of the app (rule 4).
- **RFC 23:** `ctx.call`, and `servers` of a before hook. Rule 29 also holds for `call.not_here`, and rule 34 names it. The table of `fixOf` gets it (rule 55).
- **RFC 30:** the event `call.ended`, and `call.not_here` among our own faults in rule 8.
- **RFC 31:** rule 24: a redirect is not followed at all.
- **RFC 33:** `server` in `TestApp`.
- **RFC 43:** `ctx.call`, and `servers` of a job.

## How to test it

| Rules    | Test                                                                                                                                                                                                                                                                                   |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 6   | Each wrong form. A plugin with a setting `bankAddress` and a server `bank`. `ctx.settings.get("shopSecret")` throws. A change of the list of a plugin stands in the lock file                                                                                                          |
| 7 to 12  | A call from each place: a request arrives only from the two of rule 9. `ticket.merge` calls `ticket.create`, whose before hook calls, once optional and once not. A caught `call.not_here` in an action: nothing saved                                                                 |
| 13 to 17 | An address with a path, with and without `/` at the end, and one without a path. `../admin`, `..`, `.`, an empty value, `a/b`, `%2e%2e` in the path. A header of rule 14. A line break in a header                                                                                     |
| 18 to 21 | A name that gives an address outside first and one inside later: asked once. One of two addresses inside. The hosts `0x7f.1`, `2130706433`, `[::ffff:127.0.0.1]`. Each network of rule 19, its first and last address and the ones beside it. An allowed one from a workspace: refused |
| 22, 23   | A certificate of another name, and one of an unknown authority, also with `NODE_TLS_REJECT_UNAUTHORIZED=0`: the server sees no request                                                                                                                                                 |
| 24 to 33 | A server that never answers, that sends one byte each 50 ms, that breaks off, that sends 50 MB packed in 50 kB, and a redirect to `169.254.169.254`. Each gives its reason in time, and no connection stays open                                                                       |
| 34 to 37 | Every pair of neighbours in rule 35. A marked text in path, header, secret and answer is in no entry and no error                                                                                                                                                                      |
| 38 to 40 | A hook with and without an answer. No address set                                                                                                                                                                                                                                      |

**Tried** with Node.js 26, against servers on the same computer: rules 18, 19 with 25 addresses, 22, 23, 25, 26, 28 and 29. All held with `node:https` and a `lookup` of our own. Three things came out of it: Node.js does not call `lookup` for a host that is a number, so that needs its own check. `NODE_TLS_REJECT_UNAUTHORIZED=0` counts unless the call itself asks for the proof. The message of `JSON.parse` has the beginning of the text in it.

## Changes

- 2026-12-23, rule 1: which list the lock file shows. Rule 7: a service can call where its caller can.
- 2026-12-24, rule 16: which empty parts a path may have.
- 2026-12-26, by RFC 43: the example has the new form of a job.
