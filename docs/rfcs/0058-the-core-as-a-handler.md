# RFC 58: The core as a handler

Status: accepted

Stories: none yet. The first ones that use it are those of [RFC 59](./0059-routes.md)

Decisions used: CON-02, EVO-02, FND-02, FND-05, FND-17, OPS-04

Decisions added or changed: FND-01 ([ADR 8](../decisions/adr/0008-the-app-is-a-handler.md))

## Summary

An app is a function: a request goes in, an answer comes out. Our own server is one way to run it. Hono, Next.js and Express are others, and a test is one too. Whoever opens an app in their own program keeps the process: the app installs nothing there, prints nothing and ends nothing.

The checks of RFC 36 stay one list, in one place, whichever way a request comes. What was tied to `node:http` moves to the outside.

## Example

A whole app in one file, without a schema and without a database:

```ts
// app.ts
import { openApp } from "@scope/app";
import { route } from "@scope/sdk";

const hello = route("GET /hello/:name", {
  from: "anyone",
  handle: ({ params }) => ({ hello: params.name }),
});

const app = await openApp({ routes: [hello] });
const { url } = await app.listen();
console.log(`Listening at ${url}`);
```

`node app.ts` runs it. Inside a server that is there already, `listen` is not called:

```ts
// Hono
server.all("/backend/*", (c) => app.fetch(c.req.raw));

// Next.js: app/backend/[...path]/route.ts
const answer = (request: Request) => app.fetch(request);
export { answer as GET, answer as POST, answer as PATCH, answer as DELETE };

// Express: what the app does not have goes on to the next one
server.use(app.listener);
```

In NestJS, an app inside another server is built with an adapter for that server, and in a serverless function with one more package. Here each is one line.

## Rules

### Opening and closing

1. `openApp` prepares the app of `folder` (RFC 20), opens its database, starts its plugins, and gives the app once it can answer. `folder` is by default the working folder of the process.
2. If the folder has no `app.config.json`, the configuration is empty. `runApp` and the command line go by RFC 9 rule 3 as before.
3. `routes` are routes given in code. They are added to those of the folder `routes/` (RFC 59), and count as the app's own.
4. If the app has a problem, `openApp` rejects with an `AppError`. Its `problems` are those that `prepareApp` gives, and its message names the first with its place and its fix.
5. If the database does not fit yet (RFC 20 rule 37), `openApp` tries again as that rule says, for `wait` milliseconds, by default 30,000. Then it rejects with that problem.
6. What `openApp` began before it rejects is ended first: plugins, connections, the row of the release.
7. Opening the same folder twice in one process gives two apps that know nothing of each other. The files of the app are loaded once by Node.js, and the second app has all definitions too.
8. `openApp`, `fetch`, `listener` and `close` leave the process alone: no handler for signals or for errors that nobody caught, no `process.exit`, nothing on standard output or standard error. The log goes where `log` says, by default to standard error as in RFC 30 when `listen` was called, and nowhere otherwise.
9. `close` answers new requests with `system.busy`, waits up to 30 seconds for those that run, breaks off the rest (RFC 36 rule 38), and stops the plugins as in RFC 11.
10. A second `close` gives the promise of the first.

### Three ways in

11. `app.fetch(request, from?)` takes a `Request` and gives a `Response`. It never rejects: a fault is `system.unexpected`, as in RFC 36 rule 30.
12. `app.listener(incoming, outgoing, next?)` is a listener of `node:http`, and fits Express and Connect. It needs no `this`.
13. If no address of the app fits and there is a `next`, `listener` calls it, and has read nothing of the body and written nothing.
14. `listener` takes the address from `originalUrl` if there is one, because Express cuts `url` where it is mounted.
15. `app.listen(options?)` starts the server of RFC 36. `port` and `host` win over `core.port` and `core.host`. It gives the address, and rejects with `server.cannot_listen`.
16. After `listen`, SIGTERM and SIGINT close the app and end the process with the exit code 0. With `signals: false`, they are left alone.
17. All ways lead through the checks of RFC 36 rule 12 in their order. There is one function that does them, and no way around it.
18. `runApp` (RFC 11) uses the same parts, and keeps what belongs to a process of its own: its reports, its exit codes, errors that nobody caught, and waiting without an end.

### What the way in decides

19. The rules of RFC 36 on connections hold for our own server alone: 1, 2, 4, 8 and 9, the closing of a connection in rule 10, and the steps of rule 37 that take connections. With the other two ways, the program outside decides these.
20. With `fetch`, a header that came twice was joined by a comma before we see it. A comma in `Host`, `Origin`, `Authorization` or `X-Workspace` gives `request.invalid`, as two of them do by RFC 36 rule 7.
21. With `fetch`, the host is that of the header `Host`, and without one that of the address of the `Request`.
22. `X-Forwarded-Host` and `X-Forwarded-Proto` never count.
23. The address of the sender is `from.address` with `fetch`, and that of the connection otherwise. `core.proxies` is used on it as in RFC 47.
24. If `fetch` gets no address, all such requests count as one sender wherever tries are counted (RFC 52). The log says so once: `server.unknown_sender`.
25. If something outside has read the body before us, such as `express.json()`, a route that needs the body answers `system.unexpected`. The log has `server.body_already_read`, and its fix: put the app before what reads the body.
26. `Request.signal`, and a connection that closes, abort the `signal` of the request (RFC 36 rule 28).
27. If an answer in pieces breaks in the middle, the stream of the `Response` ends with an error, and with `listener` the connection is cut. So the other side sees that something is missing.

### In development

28. The link of RFC 31 rules 13 and 14 belongs to our own server. With `fetch` and `listener` there is none, and nobody is a stranger for the lack of its cookie.
29. In development, `fetch` and `listener` answer as RFC 31 rule 15 says to a request whose `Host` is not `localhost`, `127.0.0.1` or `[::1]`, with any port.
30. They do the same if the address of the sender is known and is not one of this computer.
31. There, an `Origin` is known if it is `http://` with the `Host` of this very request, or stands in `core.allowOrigins`.

### A place of its own

32. `core.basePath`, such as `/backend`, stands in front of every address of the app, also of `/.ready`, `/.auth/` and `/w/<name>`. By default it is empty.
33. It has 1 to 4 parts in the form of RFC 36 rule 24. Another form gives `settings.invalid_value`.
34. A request that does not begin with it has an unknown address (RFC 36 rule 12, step 4), and rule 13 holds.
35. Every link that the app makes to itself begins with it.

### Time

36. RFC 36 rule 31 is replaced: the first byte of an answer has to be there after 30 seconds. Otherwise the request is broken off (RFC 36 rule 38). RFC 59 lets a route ask for more.
37. Once an answer has begun, it may go on for as long as it needs.
38. With our own server and `listener`, an answer is broken off if bytes wait to be sent and the other side takes none for 30 seconds.
39. A stop still breaks off everything after 30 seconds (RFC 36 rule 37), also an answer that has begun.

### Speed

40. With our own server and `listener`, no `Request`, `Response`, `Headers` or `URL` is made for a request, unless the code of a route asks for one. `http` has a form of its own for both sides.
41. `fetch` changes the `Request` into this form, and the answer into a `Response`. It does nothing else.

Rule 40 has a reason. Making a small `Request` took 4 to 6 microseconds here, and a `Response` that is read 12 to 14, on Node.js 24. The 57,100 plain requests a second that NestJS publishes for Fastify leave about 17 for a whole one.

## Tables and types

No tables. In the new public package `app`, which stands on `runtime`. It is not in `sdk`, because a plugin needs `sdk` and must not bring a whole app with it (FND-17):

```ts
export interface OpenOptions {
  readonly folder?: string;
  readonly routes?: readonly RoutePart[]; // RFC 59
  readonly wait?: number; // milliseconds
  readonly log?: { write(line: string): void };
}
export interface App {
  fetch(request: Request, from?: { readonly address?: string }): Promise<Response>;
  listener(incoming: IncomingMessage, outgoing: ServerResponse, next?: () => void): void;
  listen(options?: {
    readonly port?: number;
    readonly host?: string;
    readonly signals?: false;
  }): Promise<{ readonly url: string }>;
  close(): Promise<void>;
  readonly routes: readonly RouteEntry[]; // RFC 59
}
export function openApp(options?: OpenOptions): Promise<App>;
export class AppError extends Error {
  readonly problems: readonly { readonly code: string; readonly message: string; readonly fix?: string }[];
}
```

In `http`:

```ts
export interface Incoming {
  readonly method: string;
  readonly url: string; // the path and what stands behind the `?`, as it came
  readonly rawHeaders: readonly string[]; // name, value, name, value
  readonly address?: string;
  readonly signal: AbortSignal;
  readonly body: () => AsyncIterable<Uint8Array>; // called once at most
  readonly goOn?: () => void; // answers `Expect: 100-continue`
}
export interface Outgoing {
  readonly status: number;
  readonly headers: readonly (readonly [name: string, value: string])[];
  readonly body?: Uint8Array | AsyncIterable<Uint8Array>;
  readonly bodyWasRead: boolean; // false: our server closes the connection (RFC 36 rule 10)
}
export interface Handler {
  /** `undefined`: no address fits, and the caller asked to hear that. */
  answer(incoming: Incoming, options?: { readonly orNothing?: boolean }): Promise<Outgoing | undefined>;
  running(): void;
  stop(how: "asked" | "failed" | "now"): Promise<void>;
}
```

```
packages/core/http/src/handler/   handler.ts  running-requests.ts
packages/core/http/src/server/    listen.ts  stop.ts  from-node.ts
packages/core/http/src/web/       from-web.ts
packages/public/app/src/          index.ts  open-app.ts  app.ts  app-error.ts
```

Signing in (`accounts/`) answers through `Outgoing` too, and no longer writes to a `ServerResponse`.

## Errors

| Code                       | When             | What to do                                                  |
| -------------------------- | ---------------- | ----------------------------------------------------------- |
| `server.body_already_read` | Rule 25, the log | Put the app before what reads the body                      |
| `server.unknown_sender`    | Rule 24, the log | Give `fetch` the address of the sender as `{ address }`     |
| `server.cannot_listen`     | Rule 15          | As in RFC 36 rule 2                                         |
| `settings.invalid_value`   | Rule 33          | Write `core.basePath` as `/` and names of `a-z`, `0-9`, `-` |

All problems of `prepareApp` come unchanged, in an `AppError`.

## Security and tenancy

- **One list of checks.** Who asks and for which workspace is found in one function for all ways in (rule 17). A test sends the same requests through all three and compares the answers.
- **What the program outside may decide.** It reads the bytes, so its faults in reading are ours too. It can also give a false address of the sender: it is code of the same process (FND-05).
- **Development mode in a public server by mistake.** Rules 29 and 30 refuse everybody who is not on this computer. With `fetch` and no address, a stranger who forges `Host` gets through, and the guide says so. Production is the default (RFC 20 rule 28).
- **Two at the same time:** requests share nothing that belongs to one of them.
- **A crash halfway:** the process is that of the program outside. An action is saved whole or not at all (RFC 23), whoever ran it.

## What we did not choose, and why

| Option                                               | Why not                                                                                                               |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `Request` and `Response` inside as well              | One form less. But it costs about as much time as all the rest of a small request (rule 40)                           |
| An adapter package for each server                   | Each has to be kept up with versions of others. `fetch` and `listener` fit all that we know                           |
| Fastify or Hono below                                | Tried in [Q-FND-10](../spikes/Q-FND-10-reading-requests.md). Our checks would stand before it, and it adds no reading |
| `openApp` handles errors that nobody caught          | It would change what the program outside does with its own errors                                                     |
| Mounting by the path that the server outside cut off | Links that the app makes would be wrong, and nobody would notice until somebody clicks one                            |

## How to test it

- The 121 requests of Q-FND-10 through all three ways. Where a way cannot carry a request, such as a wrong `Content-Length`, the test names it.
- The example in Hono, Express and Next.js, each with a route, a sign-in, a body of 1 MB and an answer in pieces.
- After `openApp` and `close`: the same listeners on `process` as before, and nothing written.
- An answer that goes on for 40 seconds arrives whole. One whose reader stops is broken off.
- Rule 40 with `Request` and the others replaced by a counter.

## Changes to other RFCs

- **RFC 36:** rule 19 says which rules belong to our server. Rule 31 there is replaced by rule 36 here. `openServer` becomes `makeHandler` and a server around it.
- **RFC 20:** `basePath` is a setting under `core`.
- **RFC 31:** rules 13 to 18 hold for our own server. Rules 28 to 31 here say what holds elsewhere.
