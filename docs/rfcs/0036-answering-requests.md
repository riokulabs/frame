# RFC 36: Answering requests

Status: accepted

Stories: S-024.3, S-055.1, S-055.2, S-055.4, S-055.5, and of S-043.2 and S-043.3 what holds for every protocol

Decisions used: CON-01, CON-02, CON-03, CON-16, FND-06, IDN-05, OPS-04, TEN-07

Decisions added or changed: none

## Summary

`http` has the one server of an app. It finds out who asks and for which workspace, in one fixed order. Only then it hands the request to an **edge**: a plugin that speaks one protocol, such as REST. The edge gets this person and this workspace and cannot choose others, so a new protocol is no back door.

When the server is asked to stop, it says so at once, goes on answering for 5 seconds, finishes what runs, and only then stops the plugins.

## Example

An edge names its addresses in the manifest:

```json
{ "key": "ping", "answers": ["/api/ping"] }
```

```ts
import { definePlugin } from "@scope/sdk";

export default definePlugin({
  async answer(ctx, request) {
    if (request.method !== "POST" || request.path.length > 0) return ctx.failed({ code: "request.unknown_address" });
    const answer = await ctx.run("ticket.create", await request.json(), request.headers["idempotency-key"]);
    return answer.ok ? { status: 201, body: JSON.stringify(answer.output) } : ctx.failed(answer);
  },
});
```

Somebody who is not signed in gets this, and no code of the plugin runs:

```
POST /w/acme/api/ping HTTP/1.1

HTTP/1.1 401 Unauthorized
Content-Type: application/problem+json
WWW-Authenticate: Bearer

{
  "title": "Sign in first.",
  "status": 401,
  "code": "auth.required",
  "request": "0af7651916cd43dd8448eb211c80319c",
  "retry": false
}
```

## Rules

### The server

1. `http` listens at `core.host` and `core.port` (RFC 31 rule 11), with `node:http`. In development, that is both `127.0.0.1` and `::1`, as that rule says. In production, `core.host` is `0.0.0.0` by default. An app without an edge listens too, because of rule 5.
2. In production, it listens as soon as the settings are right, before the database is looked at. Otherwise nobody could tell a server that waits for its database from one that hangs, and it would be started again and again (S-052.3). In development, it listens after the database fits, because `dev` keeps the app from before at the same port until then. If it cannot listen at each of its addresses, `runApp` ends with `server.cannot_listen`, which names `core.port` or `core.host` and the code of the system, such as `EADDRINUSE`. No plugin was started then.
3. Until the app is running, each request gets `system.busy`, but for those of rules 5 and 42.
4. A connection stays open for 75 seconds after an answer. A new one that has sent nothing yet falls under rule 9: after 10 seconds it gets 408 and is closed. So a program in front that opens connections ahead can see this 408, and the guide says so. The guide says that whatever stands in front has to close its own earlier. Otherwise it sends a request into a connection that is just being closed.
5. `GET /.ready` gives 200 with `ready`, or 503 with `not ready`, as text and with nothing else. It is `ready` as RFC 30 rule 43 says. `HEAD` gets the same without the text. Both are answered before every check, also when everything else is full. If code computes without a pause, there is no answer meanwhile, and the guide has the one who asks wait for half a second.
6. Every address whose first part begins with a dot belongs to the framework. No plugin can have one.

### What is read of a request

7. These give `request.invalid`, before anything else is done with the request:
   - more than one `Host`, `Authorization`, `Content-Type`, `Idempotency-Key`, `If-Match`, `Origin` or `X-Workspace`. Node.js would take the first one without a word, and a program in front may take the last;
   - an address that does not begin with `/`;
   - a part of the address that is empty, also the last one of `/api/ping/`, that is `.` or `..`, that cannot be decoded, or that holds `/`, `\` or a control character after it was decoded once;
   - a name or value behind the `?` that cannot be decoded. A `+` there is a space.

   `/` alone has no part, so it is an address that no edge has.
8. What Node.js cannot read, such as both `Content-Length` and `Transfer-Encoding`, or more than 16 KB before the body, it refuses by itself with 400, 408 or 431. This answer has no body, and there is no entry in the log. In development, the window has a line for it (RFC 54 rule 36).
9. The lines before the body have to be there within 10 seconds. `http` looks for late ones every second (`connectionsCheckingInterval`), not every 30 as Node.js does by itself.
10. The body is read only when the edge asks for it, so after all checks of rule 12. It has at most `core.bodyLimit` bytes, by default 1,048,576 and at most 16,777,216, and has to be there within 10 seconds. Otherwise the answer is `request.too_large` or `request.too_slow`, and the rest is not read. The answer goes out at once, but a program that sends everything before it reads can lose it with the connection. If `Content-Length` says already that it is too large, nothing is read. With `Expect: 100-continue`, the other side is told to go on only when the edge asks for the body.

    If an answer is given before the whole body was read, whoever gives it, it has `Connection: close`. After it, `http` ends its own side, reads no more, and closes the connection when the other side does, or after 2 seconds. Without this, Node.js goes on reading and throws it all away, without a limit. If it closed at once, a program that is still sending would often see a broken connection in place of the answer.
11. `json()` takes `application/json` and types that end in `+json`, in UTF-8, without `Content-Encoding`. It uses the reader of RFC 9 rule 49. A key that stands twice, more than 20 levels, or another type gives `request.invalid`, with the line and column and nothing of the text.

### The first checks, in this order

12. The first one that does not pass gives the answer:

    | Step | Checked                                                                  | Answer                                                                            |
    | ---- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
    | 1    | Is it `/.ready` or `/.live`?                                             | Rule 5 or 42                                                                      |
    | 2    | Can it be read (rule 7)?                                                 | `request.invalid`                                                                 |
    | 3    | In development: is it a stranger's (RFC 31 rules 13 to 18)?              | That of `/.ready`                                                                 |
    | 4    | Does an edge have this address?                                          | `request.unknown_address`                                                         |
    | 5    | Does it come from a page of another website (rules 18 to 21)?            | `auth.cross_site`                                                                 |
    | 6    | Who asks (rule 22)?                                                      | `auth.required`, another code that begins with `auth.`, or `system.busy` (RFC 39) |
    | 7    | Which workspace (rules 13 to 17), and is the asker in it?                | `workspace.not_found`                                                             |
    | 8    | Can the workspace be used now?                                           | `workspace.unavailable`, later also `workspace.suspended`                         |
    | 9    | Is there a place for it ([RFC 64](./0064-fair-turns.md) rules 18 to 21)? | `system.busy`, or `limit.exceeded` with the limit `core.requestsAtOnce`           |

    Step 9 comes before step 6 for a request that brings a token or a sign-in: as soon as its line is known, and before the database is asked who that is. For every other one it comes last, before any code runs. The body has not been read then.

    Between steps 2 and 3, `http` answers the question of a browser by rule 21, because a browser never sends a cookie with it. In development, its `Host` has to be right too (RFC 31 rule 16).

    At step 3, `http` also answers the link of RFC 31 rule 13. A request with a wrong `Host` or `Origin` ends there. One that only lacks the cookie of the link goes on if it brings a sign-in or a token, and gets the answer of step 3 if step 6 does not know it.

    Everything after that belongs to the edge: the form of its own requests, then the action (RFC 23). So steps 1 to 5 say nothing that depends on a workspace, and somebody unknown hears `auth.required` for each workspace, whether it exists or not.

### Which workspace

13. With `core.workspaces` as `one` (RFC 35 rule 1), each request means the one workspace. No way of rule 14 is looked at.
14. With `many`, a request can name its workspace in these ways:
    - **Path:** `/w/<name>` in front of the address of the edge. This always works. No edge can have an address whose first part is `w`.
    - **Host:** if `core.workspaceHost` is set, such as `*.example.com`. The one part of `Host` in place of the `*` is the name. A port is not looked at. The host of `core.publicUrl` names no workspace, also if it fits: it is the common address, for the path and for tokens. A workspace that is called as that one part is reached by its path.
    - **Token:** the workspace for which it was given out.
    - **Header:** `X-Workspace`, if `core.workspaceHeader` is `true`. It is off by default, and then the header counts for nothing.
15. Each way that names one is looked up (RFC 35 rule 11). All have to mean the same workspace, by its ID. No way wins over another.
16. The answer is `workspace.not_found`, with the same text, if no way names one, if one of them names none that exists, if two differ, or if the asker does not belong to it. All ways are looked up in each of these cases.

    **With a sign-in too, who asks comes first** (step 6 before step 7), with one workspace and with many. Whoever has an ended sign-in never reaches the directory, however many names they invent. But the line of [RFC 64](./0064-fair-turns.md) has to be known before anybody is asked. So a server remembers of each sign-in how its requests have named the workspace, by all ways of rule 14 together, which workspace that was, and whether the sign-in counted there:
    - **The line is always that of the table in RFC 64 rule 3,** and "this company" there is the one that is remembered for these names. So a cookie without a right seal that is not known to count, and a sign-in that has ended, stand with those who are not signed in, whatever they name. Names that meant no workspace count like a workspace in which the asker is not.
    - **Only a sign-in with a right seal, of which nothing is known under these names,** stands in the line of new sign-ins. Then one request of it asks at a time, until it is known whether the asker belongs to the workspace (RFC 64 rule 5).
    - **What is remembered decides about the line alone,** and never about access. Each request asks who that is, looks up the workspace (RFC 35 rule 12) and asks for the member.
    - **If the names mean another workspace by now,** the request goes on like one with names that the server does not know, also with one at a time and the 20 of RFC 64 rule 5. It never enters the line of a workspace before it is known that the asker belongs to it. It starts anew in this way once at most. If the names mean yet another one after that, it stands with those who are not signed in until the asker is found in it.
    - **Of one sign-in, 20 of these are remembered at most,** also counting those that meant no workspace. The one that was not used for longest goes first. A name that no workspace can have by its form (RFC 35 rule 4) is never kept as it came: all of them are remembered as one and the same.
    - **A sign-in that has ended is asked for each time,** in the line of those who are not signed in. It is not refused from memory: on several servers of one database, a sign-in that was just made can look like one that is not there.

17. If a token is for another workspace than the rest says, the log has `workspace.mismatch` with both IDs. The answer does not say so.

### Requests from other websites

18. A request that brings a cookie of a sign-in, and is not `GET` or `HEAD`, needs a sign that it comes from a page of the app itself. This holds for a question too, with `QUERY` or `POST` (S-043.6).
19. It passes if `Origin` stands in `core.allowOrigins` (RFC 31 rule 20), or if `Sec-Fetch-Site` is `same-origin` or `none`. If there is no `Sec-Fetch-Site`, `Origin` has to be the origin of `core.publicUrl`, with `core.workspaceHost` the host of this very request with `https`, if it fits, or in development one that RFC 31 rule 17 takes. On a host that fits `core.workspaceHost`, the origin of `core.publicUrl` does not count, unless it is this host. Everything else is `auth.cross_site`: also `same-site`, because the neighbour may be another customer, and a request without either of the two.
20. A request with a token and without such a cookie needs no sign: a browser never adds a token by itself. One with both gives `auth.required`, and the text says that only one of them may be there.
21. A browser asks first (`OPTIONS` with `Access-Control-Request-Method`) whether a page of another address may send something. For an entry of `core.allowOrigins`, `http` says yes, for the methods and headers that were asked for, with cookies, and for 10 minutes. The answers to this page then have `Access-Control-Allow-Origin` with its address, and `Vary: Origin`. For all others, the answer is 204 without any of these headers, so the browser stops it. The question says nothing about an address, a person or a workspace. No plugin takes part in this.

    The answer of a company's sign-in service comes from another website and needs no exception. It goes to an address that uses no cookie of a sign-in, so rule 18 does not hold for it. The design of signing in brings that address.

### Who asks

22. `http` gets two functions. `whoAsks` takes the cookies and `Authorization`, and gives a user, a token with its asker (RFC 23 rule 36) and workspace, or a code that begins with `auth.`, or `system.busy` while the directory cannot be reached (RFC 39). `memberOf` takes a user and a workspace, and gives the asker or nothing. If a cookie of a sign-in comes twice, the answer is `auth.required` before `whoAsks` is called: a page under a neighbour's host can set a second one, and nobody can tell which is right. Until the design of signing in brings both, `whoAsks` always gives `auth.required`. A test passes its own.
23. A token is taken from `Authorization: Bearer` alone, never from the address.

### Edges

24. `answers` in the manifest lists 1 to 10 addresses, each of 1 to 4 parts of `a-z`, `0-9` and `-`. A wrong one, or one whose first part is `w`, gives `plugin.invalid_manifest`. If the address of one plugin is that of another, or begins with all its parts, both give `plugin.address_taken`, which names the two. Whole parts are compared: `/webhooks` is allowed, and `/api/pinger` stands beside `/api/ping`. A check finds this too.
25. A plugin with `answers` has the function `answer`, and one without has none. One without has no `describe` either. Otherwise it is `plugin.manifest_mismatch`.
26. `answer` gets a context for this request alone. `run`, `dryRun` and the questions of RFC 27 work for the asker and the workspace of steps 6 and 7, with the cause `request`. The edge learns neither from the context. There is no way to name another.
27. `request.path` has the parts after the address of the edge, each decoded. `request.query` is the list of names and values in their order, so one that stands twice is seen. `request.headers` has neither `cookie` nor `authorization` nor `x-workspace`. It also has none of `x-forwarded-for`, `forwarded` and `x-real-ip`, whether `core.proxies` names a proxy or not, because each can hold the address of the sender (RFC 47 rule 8). Headers that only one provider sends, such as `cf-connecting-ip`, stay. So this prevents a mistake and is no wall.
28. `request.signal` is aborted when the other side is gone, or by rule 38. An action that runs then is not stopped: it ends within its 5 seconds.
29. The edge gives a status from 200 to 599, headers and a body: a text, bytes, or pieces that come one after another. A wrong status or header counts as in rule 30. So does one of these headers, which belong to `http` alone, whatever their value:
    - `Content-Length`, `Transfer-Encoding`, `Connection`, `Keep-Alive`, `Trailer` and `Upgrade`. `http` works out the length in bytes. With a wrong one, the rest of an answer would be read as the beginning of the next, which may be for somebody else;
    - every one that begins with `Access-Control-`. Otherwise an edge could let a website read what rule 21 does not allow;
    - `Set-Cookie` with the name of a cookie of a sign-in.

    A `Vary` of the edge is kept, and that of rule 21 is added. For `HEAD`, 204 and 304, `http` sends no body, also if the edge gives one.
30. If `answer` throws, or gives nothing usable, the answer is `system.unexpected`, with the number of the request. The log has the error as RFC 30 rule 11 says. All other requests go on.
31. If the answer has not begun after 30 seconds, the request is broken off as in rule 38. This is never too early, and at most 1 second too late, because one timer looks after all requests. With another limit, such as in a test, it is at most a thirtieth of it. How long an answer may take that has begun stands in [RFC 64](./0064-fair-turns.md) rule 20, and the times of rule 37 are exact.
32. `describe`, a function of the edge, gets the actions and collections at the start (RFC 37 rules 27 and 28). It gives the patterns of its addresses, what it offers, and its documents, which `http` answers itself. An answer can name one as `route`. The numbers of RFC 30 have that one, and `other` for any that was not given at the start.

### The form of a failure

33. Each failure of the checks, and each that an edge gives with `ctx.failed`, is a document of RFC 9457 with the type `application/problem+json`:
    - `title`, the message, or that of the table of rule 35 if the edge gives none; `status`; `code`; `request`, the number of RFC 30 rule 3
    - `retry`: `true` if the same request can work later: for `system.busy`, `request.in_progress`, `request.too_slow`, `limit.exceeded` and `workspace.unavailable`. For `system.outcome_unknown` only if each action that the edge began in this request had a key: without one, the same request could save everything twice
    - what else is in `ActionFailure`: `fix`, `fields`, `faults`, `more`, `current`, `hook` and `action`

    `type` is left out, which the standard allows, until the errors have pages of their own.

34. An edge whose standard asks for another form, such as MCP, writes its own from the same data. The checks of rule 12 answer in the form of rule 33 for every edge.
35. The status goes by the code. The first line that fits counts, and one table in the code has them:

    | Code                                                                                                                                     | Status |
    | ---------------------------------------------------------------------------------------------------------------------------------------- | ------ |
    | `auth.cross_site`, `auth.missing_scope`                                                                                                  | 403    |
    | Any other with `auth.`                                                                                                                   | 401    |
    | `workspace.not_found`, `data.not_found`, `action.unknown`, `request.unknown_address`                                                     | 404    |
    | `action.failed`, `action.hook_failed`, `action.undeclared`, `action.too_deep`, `system.unexpected`                                       | 500    |
    | `action.too_slow`, `workspace.unavailable`, any other with `system.` or `database.`                                                      | 503    |
    | Any other with `access.` or `workspace.`, any with `approval.`                                                                           | 403    |
    | `request.wrong_method`                                                                                                                   | 405    |
    | `request.too_slow`                                                                                                                       | 408    |
    | `request.too_large`                                                                                                                      | 413    |
    | `request.key_reused`, any with `input.`, `money.` or `decimal.`, `data.query_too_large`, `data.query_too_slow`, `data.page_mark_invalid` | 422    |
    | `request.in_progress`, `request.replay_unavailable`                                                                                      | 409    |
    | Any other with `request.`                                                                                                                | 400    |
    | `migration.unknown_state`, `migration.release_too_old`                                                                                   | 409    |
    | `data.version_conflict`                                                                                                                  | 412    |
    | `data.version_required`                                                                                                                  | 428    |
    | Any with `limit.`                                                                                                                        | 429    |
    | Any with `allocation.`, any other with `action.`, `state.` or `data.`, `settings.not_set_up`                                             | 409    |
    | Any other                                                                                                                                | 500    |

    So every code that is ours by RFC 30 rule 8 has 500 or above, and no other has. An RFC that adds a code of its own area adds a line here. A code of the last line is not passed on: the answer has `system.unexpected`. Those are codes that only a developer or operator sees, such as `plugin.` and `schema.`. A test holds the list of the codes that a caller can get, and none of them is in the last line.

36. 401 has `WWW-Authenticate: Bearer`. If `retry` is `true` with 429 or 503, there is `Retry-After`, 1 second if nobody says more. After a refusal because of too many who want a connection to the database, it is as in [RFC 64](./0064-fair-turns.md) rule 16. With `limit.exceeded`, `limit` can name the setting of the limit, such as `core.turns`. Every answer has `X-Content-Type-Options: nosniff`, and `Cache-Control: no-store` unless the edge says something else. None has `Server` or `X-Powered-By`.

### Stopping

37. From the moment that a stop is asked for:

    | After                                                            | What happens                                                                                                                                                                                                 |
    | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
    | At once                                                          | `/.ready` says no. Requests are answered as before, each with `Connection: close`                                                                                                                            |
    | 5 seconds                                                        | No new connection is taken, and those without a request are closed. In development, and if the app was not running yet, this comes at once. Live updates end here ([RFC 68](./0068-live-updates.md) rule 42) |
    | 30 seconds                                                       | What still runs is broken off (rule 38)                                                                                                                                                                      |
    | When nothing runs any more, but not before the step of 5 seconds | The plugins are asked to stop (RFC 11 rule 15)                                                                                                                                                               |

    What is broken off has 1 second more to send its last answers. Only then, at 31 seconds, does the kernel give up on the server and report `server.stop_failed`. The whole stop still has 40 seconds (RFC 11 rule 18), so the plugins have 9 at least.

38. A request is broken off so: its `signal` is aborted. If no byte of the answer was sent, it gets an answer. That is `system.outcome_unknown` if an action was begun in this request that succeeded or has not ended, and otherwise `system.busy`. The code of a route without `writes` that is no `GET` or `QUERY` counts as an action without a key that has succeeded, from its first line to the end of the request, however it ends: also if it threw, refused or has answered already, and a rule around it still runs. It may have done something outside of the app, and nothing undoes that. So nobody is told to send it again, also if the request had a key: such a route ignores it (RFC 58). If a part was sent, the connection is cut off without an end, so the other side sees that something is missing.
39. After an error that nobody caught (RFC 11 rule 23), `/.ready` says no and no new connection is taken. What runs has 3 seconds, and is then broken off. The kernel gives up on the server at 4 seconds. The plugins have the rest of the 5, so 1 second at least.
40. A second `stop()` (RFC 11 rule 19) breaks everything off at once. What the server does from then on is no problem of the report. If it threw before, that stays in it (RFC 11 rule 19).
41. If something was broken off, the log has the entry `server.broken_off`: how many requests, and how many for each action.
42. `GET /.live` gives 200 with `live`, as text and with nothing else, and `HEAD` the same without the text. It asks nobody, so a database that is down does not change it, and neither does a stop: it says so as long as a connection is taken. As `/.ready`, it is answered before every check, also when everything else is full, and counts for no limit. No answer can mean that the process hangs, and also that far more requests come than it can take: a new connection then waits in the system before the app sees it, for 5 to 13 seconds with three times too many. So the guide has the one who asks wait for 30 seconds, and start a server again only after the third time in a row without an answer. Otherwise a rush would start all servers again at once.

## Tables and types

No tables.

```ts
// contracts. PluginManifest gets:  answers?: readonly string[];
// PluginCode gets:
//   answer?(ctx: EdgeContext, request: EdgeRequest): Promise<EdgeAnswer>;
//   describe?(about: Described): Description; // RFC 37
export interface EdgeRequest {
  readonly method: string;
  readonly path: readonly string[];
  readonly query: readonly (readonly [name: string, value: string])[];
  readonly headers: Readonly<Record<string, string>>; // names in lowercase
  readonly signal: AbortSignal;
  json(): Promise<unknown>;
  bytes(): Promise<Uint8Array>;
}
export interface EdgeAnswer {
  readonly status: number;
  readonly headers?: Readonly<Record<string, string | readonly string[]>>;
  readonly body?: string | Uint8Array | AsyncIterable<Uint8Array>;
  readonly route?: string;
}
export type Failure = Pick<ActionFailure, "code"> & Partial<Omit<ActionFailure, "ok" | "code" | "request">>;
export interface EdgeContext extends PluginContext {
  readonly actions: Actions; // RFC 14
  run(action: string, input: unknown, key?: string): Promise<ActionAnswer>;
  dryRun(action: string, input: unknown): Promise<DryRunAnswer>;
  find(question: unknown): Promise<Page>; // RFC 27
  totals(question: unknown): Promise<Totals>;
  history(
    collection: string,
    id: string,
    options?: { readonly before?: number; readonly limit?: number },
  ): Promise<HistoryPage>; // RFC 25
  readonly described: Described; // RFC 37
  linkTo(parts: readonly string[], query?: string): string; // a path below this address of the edge, with `/w/<name>` if the request had it
  failureOf(error: unknown): Failure | undefined; // of an error from `find`, `totals`, `history`, `json` or `bytes`
  failed(failure: Failure): EdgeAnswer;
}
```

`json()` and `bytes()` reject with an error that `http` knows. If the edge does not catch it, the answer has its code.

```ts
// http
/** `code` begins with `auth.`, or is `system.busy`. */
export type Who =
  | { readonly kind: "user"; readonly user: string }
  | { readonly kind: "token"; readonly asker: Asker; readonly workspaceId: string }
  | { readonly kind: "nobody"; readonly code: string };
export interface Credentials {
  readonly cookies: Readonly<Record<string, string>>;
  readonly bearer?: string;
}
export interface HttpServer {
  running(): void; // rule 3
  stop(how: "asked" | "failed" | "now"): Promise<void>; // rules 37, 39 and 40
}
export function openServer(options: {
  readonly core: CoreValues; // RFC 31
  readonly mode: AppMode;
  readonly edges: readonly Edge[];
  readonly signInCookies: readonly string[]; // their names: rule 18
  readonly whoAsks: (credentials: Credentials) => Promise<Who>;
  readonly memberOf: (user: string, workspaceId: string) => Promise<Asker | undefined>;
  /** RFC 35 rule 11. If the list of workspaces cannot be read, it rejects with `workspace.unavailable`. */
  readonly find: (by: { readonly id: string } | { readonly name: string } | "only") => Promise<Workspace | undefined>;
  readonly contextOf: (edge: string, at: { workspaceId: string; asker: Asker; request: string }) => EdgeContext;
  readonly report: (entry: HttpReport) => void; // RFC 30
}): Promise<{ readonly ok: true; readonly server: HttpServer } | { readonly ok: false; readonly code: string }>;
```

`Edge` has the key, the addresses, `answer` and `describe`. `http` also gets a function that tests the right `core.description.read`. `Workspace` is that of RFC 35, and `HttpReport` the data for an entry of the log.

```
packages/core/http/src/server/    server.ts  listen.ts  stop.ts
packages/core/http/src/request/   request.ts  address.ts  body.ts
packages/core/http/src/checks/    checks.ts  workspace.ts  cross-site.ts
packages/core/http/src/answer/    answer.ts  status.ts  problem.ts
```

`http` knows no database, no action and no protocol of an edge. `runtime` passes it the functions.

## Errors

| Code                      | When            | What to do                                                                      |
| ------------------------- | --------------- | ------------------------------------------------------------------------------- |
| `request.invalid`         | Rules 7 and 11  | The place is named, never the value                                             |
| `request.unknown_address` | Step 4          | Look at the description of the app                                              |
| `request.too_large`       | Rule 10         | Send less, or raise `core.bodyLimit`                                            |
| `request.too_slow`        | Rule 10         | Send it again                                                                   |
| `auth.cross_site`         | Rule 19         | Send it from the app itself, or allow the address                               |
| `auth.required`           | Step 6, rule 20 | Sign in, or send a token                                                        |
| `workspace.not_found`     | Rule 16         | Look at the name                                                                |
| `system.unexpected`       | Rules 30 and 35 | Search the log for the number                                                   |
| `system.busy`             | Rules 3 and 38  | Send it again                                                                   |
| `system.outcome_unknown`  | Rule 38         | With a key: send it again with the same one. Without: look whether it was saved |
| `server.cannot_listen`    | Rule 2          | Stop the program that has the port, or choose another                           |
| `plugin.address_taken`    | Rule 24         | Disable one of the two plugins                                                  |
| `plugin.invalid_manifest` | Rule 24         | Correct `answers`                                                               |

## Security and tenancy

- **Who are the customers?** Without a sign-in, every workspace gets the same `auth.required`. With one, `workspace.not_found` is the same for "does not exist" and "not yours". How long the answer takes is not hidden: a name that was asked for before is found faster (RFC 35 rule 12). One exception: while the database of an isolated workspace is down, nobody can say who belongs to it. Then everybody with a sign-in hears `workspace.unavailable`, and so learns that this name exists. Otherwise its members would be told that their workspace is gone.
- **An edge with a fault** cannot act for another person or workspace through its context. An edge that means harm can: it is code in the same process (FND-05).
- **Two readings of one request:** rules 7 and 8. What stands in front and the app cannot take two different hosts or paths from it.
- **The host is believed** only as a name of a workspace, and then the asker still has to belong to it. The guide says that a program in front passes `Host` on as it came. `X-Forwarded-Host` and `Forwarded` count for nothing.
- **Large and slow requests** from nobody: at most 16 KB and 10 seconds, because the body is read after step 6, and the connection is closed within 2 seconds if the answer comes earlier (rule 10).
- **A page in the browser of a member** can send nothing that changes, and no question, without `core.allowOrigins`. A link to a `GET` works from everywhere, and `GET` never changes anything. The design of REST has to keep to that.
- **Twice:** the key of a request goes to RFC 23 as it is. **A crash:** the connection breaks, and the same key gives the first answer.
- **What is in the address** can be in the logs of programs in front. Ours has the pattern alone.

## Changes to other RFCs

- **RFC 9 and 13:** the manifest may have `answers`, and a plugin `answer` and `describe`. Settings under `core` come from RFC 20.
- **RFC 11:** before rule 15, a stop waits for the server (rules 37 and 39 here). `startApp` gets a function for that. A plugin may still be called while requests end.
- **RFC 20:** rule 28 gets `bodyLimit`, `workspaceHost` and `workspaceHeader`. `runApp` opens the server between rules 41 and 42.
- **RFC 30:** `request.unknown_address` and `request.too_slow` join the list of codes of rule 8. In rule 26, the pattern comes from rule 32 here. `events.ts` gets `server.broken_off` and `workspace.mismatch`. The address of rule 43 is `/.ready`.
- **RFC 23:** `settings.not_set_up` reaches the caller as it is.
- **RFC 31:** the question of a browser (rule 21 here) comes before a stranger is looked for. Rule 11, the default of `core.host` is for development. A stranger's request is found at step 3. If it brings a sign-in or a token, steps 5 and 6 come first, and whoever is nobody there gets the answer of step 3.
- **RFC 6:** its error has `trace`. It is `request` now, and `type` is left out.

The lines under "Changes" there follow once RFC 27, 30, 31 and 35 are merged.

## What we did not choose, and why

| Alternative                                          | Why not                                                                                                                               |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| A framework for servers, such as Fastify or Hono     | Routes, hooks and plugins of its own come with it, beside ours. We need one list of checks, and Node.js reads the requests either way |
| Each edge finds out by itself who asks               | More freedom for a protocol. But then each new edge can forget a check                                                                |
| Looking for the workspace first, then who asks       | One step less for a stranger. But then they learn which workspaces exist                                                              |
| `/ready` without the dot                             | Everybody knows it. But an app or plugin may want that address                                                                        |
| No answers for the 5 seconds after a stop            | A shorter stop. But a distributor hears of it only at its next question, and until then sends requests that would fail                |
| A secret value in each form against foreign websites | Works in very old browsers too. But every page and program would have to carry it along                                               |
| HTTP/2 in the app                                    | Several requests on one connection. But browsers want it encrypted, and the program in front does that already                        |

## Left out

- Addresses, questions and the description of REST (S-043), and MCP. Each is an edge.
- Signing in, tokens, and what a workspace shows to everybody without a sign-in.
- Limits and places (S-056), and a workspace that is suspended (S-040). Steps 8 and 9 are theirs.
- Loading up and down files, and live changes. They get longer times than rules 10 and 31.
- Jobs while the server stops (S-055.3), the example of a distributor, and the big test of S-055.
- Encryption in the app itself, and the network address of the sender.

## How to test it

A server on a free port, with an edge and functions made up in the test. No database is needed.

| Story            | Rules             | Test                                                                                                                                                                                                                                                                                                        |
| ---------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S-024.3          | 12 to 17          | Each way alone, each pair with the same and with two workspaces, none; unknown, foreign, and one's own. All failures are equal but for `request`. The log has `workspace.mismatch` in one case only. A header that is off. The common address that fits `core.workspaceHost`, with a token and with a path  |
| S-024.3          | 12, 22            | Nobody, with a name that exists and one that does not: equal. The body was not read, and the edge not called. A body that never ends, fast and slow: the connection is closed within 2 seconds. Bodies of 2 and 20 MB from a program of its own: the answer arrives. A cookie of a sign-in that comes twice |
| S-043.2, S-043.6 | 18 to 21          | Each value of `Sec-Fetch-Site` and none, with each kind of `Origin`, for `GET`, `POST` and `QUERY`, with a cookie, a token, and both. The first question of a browser, allowed and not, in development without the cookie, and with a wrong `Host`                                                          |
| S-043.3          | 7 to 11, 33 to 36 | Two hosts, a full address, `%2f`, `..`, `//`. A body of the limit and one byte more, with and without `Content-Length`. Every code of the RFCs has the status of the table, and those of RFC 30 rule 8 are 500 or above                                                                                     |
| S-052.3          | 2, 3, 42          | In production, a database that is down at the start: `/.live` says `live`, `/.ready` says no, any other address `system.busy`. Then the database comes, and all goes on. The same three while everything is full, and 1 second after a stop. A port that is taken: the end, and the database was not asked  |
| S-055.1, S-055.5 | 37 to 41          | With short times: 20 connections that go on asking while it stops: none fails. One that runs too long before and after its first byte, with an action done, running and none. A second stop. An error that nobody caught                                                                                    |
| S-055.2          | 1 to 6            | Asked before the app runs, while it runs, and during the stop. A port that is taken: no plugin was started                                                                                                                                                                                                  |
| S-055.4          | 26 to 32          | An edge that throws before and after its first byte, gives status 99, a header with a line break, or each header that belongs to `http`. A text with many `é`, then a second request on the same connection: both answers are whole. A second request at the same moment is answered                        |

**Tried so far,** with Node.js 26.15.1 on Linux: 20 connections went on asking while the server said `Connection: close` for 1.5 seconds and then closed: 1,247 answers, none failed. An answer that was cut off is an error for `fetch`, with and without `Content-Length`. The refusal of a body that was not read arrived 20 of 20 times. Two `Host` lines and a full address are taken without a word: hence rule 7. An answer of 401 that comes before a body without an end: without `Connection: close`, one connection sent 457 MB in 0.4 seconds and stayed open. With it and closing at once, `fetch` got the answer to a body of 20 MB only 3 of 20 times. With the 2 seconds of rule 10, `curl` and `fetch` got it 20 of 20 times each, with 2 and with 20 MB, and the server read 3.3 MB at most.

**Not tried yet:** the end of the 2 seconds with a program that never closes, a program in front of the app, and the load of S-055.

## Changes

- 2026-12-25, rule 38: the code of a route without `writes` counts as begun. A `POST` that takes money at another service said "send it again" when the server stopped.
- 2026-12-23, rule 33: `fix` is in the answer. Without it, DEV-01 did not hold. Rule 10: the bytes, and what a trial with a program showed that reads only at the end.
- 2026-12-23, by RFC 37: `describe` in place of `routes`, `linkTo`, `failureOf`, and 405. Rule 19 says that the common address is a neighbour of the workspaces.
- 2026-12-23, rule 12: whether a token is right cannot be said while the directory is not reachable (RFC 39).
- 2026-12-23, by RFC 40: codes with `allocation.` have the status 409.
- 2026-12-23, rule 40: a second `stop()` does not make the server a problem.
- 2026-12-23, rule 22: `whoAsks` can also give `system.busy`. Rule 12 allowed it already.
- 2026-12-23, rule 4: a new connection without a request. Node.js counts it as a late one, and building showed it.
- 2026-12-23, rules 37 and 39: the kernel waits 1 second longer than the server. With the same time for both, the app could end while the last answers were on their way, and report a fault that was none.
- 2026-12-24, by RFC 54, rule 8: a line in the window.
- 2026-12-24, rules 27, 31 and 35: headers with the address of the sender, what the 30 seconds cover, and the status of two codes of a migration. They were 500, although the app has no fault.
- 2026-12-25, by RFC 64, rule 36: `Retry-After` for whoever got no connection, and `limit`.
- 2026-12-25, by RFC 64, rule 12: step 9, the place among the requests in progress.
- 2026-12-25, rule 31: up to 1 second late, for one timer in place of one for each request. The 30 seconds end when the answer begins, as in RFC 58 and as the code has it.
- 2026-12-25, rule 16: with many workspaces, that of a sign-in is looked up before who asks. The answers are the same.
- 2026-12-25, rule 16: who asks comes first also with many workspaces. The line comes from what a server remembers of the sign-in.
- 2026-12-26, rule 16: a request starts anew once at most.
- 2026-12-26, by RFC 25: an edge can ask for the history of a record.
- 2026-12-26, by RFC 68, rule 37: live updates end when the door closes, and not after 30 seconds.
- 2026-12-26, rules 2, 3, 12 and the new 42: `/.live`, and in production the port opens before the database is looked at. A tool that asks whether a server lives would otherwise start every server again for as long as a database is down.
