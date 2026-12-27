# Inside another server

`npx fw-dev start` runs the app as a program of its own. If you have a server already, the app can answer in it, at the same port:

```ts title="server.ts"
import { createServer } from "node:http";
import { createApp } from "@unpublished/app";

const app = await createApp({ folder: import.meta.dirname });

const server = createServer((request, response) => {
  app.listener(request, response, () => {
    response.end("This is my own page.\n");
  });
});
server.listen(Number(process.env["APP__CORE__PORT"] ?? 3000), "127.0.0.1");

process.once("SIGTERM", async () => {
  server.close();
  await app.close();
});
```

```sh
node server.ts
```

The app takes what it has an address for: your routes, `/api/v1`, signing in and `/.ready`. Everything else goes on to the function behind it.

In a clone of the framework, `@unpublished/app` is there already. `folder` is the one with `app.config.json`.

> Our tests run the program above. The examples for Express, Hono and Next.js follow the documentation of those servers, and no test runs them yet.

## Express

```ts
import express from "express";

const server = express();
server.use(app.listener);
server.use(express.json());
server.get("/about", (_request, response) => {
  response.send("About us");
});
server.listen(3000);
```

- **Put it before `express.json()`,** and before everything else that reads the body. A body can be read only once.
- **Put it at the top, and not below an address.** With `server.use("/desk", app.listener)`, the app still sees `/desk/invoices`, and has no such route.

## Hono

Hono works with `Request` and `Response`, and so does `app.fetch`:

```ts
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { Hono } from "hono";

const server = new Hono();
server.get("/about", (c) => c.text("About us"));
server.all("*", (c) => app.fetch(c.req.raw, { address: getConnInfo(c).remote.address }));
serve({ fetch: server.fetch, port: 3000 });
```

`fetch` hands nothing on: what the app does not know is a 404. So your own routes come first.

**`address` is that of the connection.** The app counts with it how often somebody tries to sign in. Never take it from a header, because whoever asks can write that. Without an address, such requests fail in production, and the log has `server.sender_unknown`.

## Next.js

Next.js needs a [server of your own](https://nextjs.org/docs/app/guides/custom-server) for that. Give its handler what the app does not have:

```ts
import next from "next";

const pages = next({ dev: process.env["NODE_ENV"] !== "production" });
await pages.prepare();
const handle = pages.getRequestHandler();
const server = createServer((request, response) => {
  app.listener(request, response, () => handle(request, response));
});
```

Often it is easier to let the two run beside each other, with a [proxy](./proxy.md) that sends some addresses to the app and the rest to Next.js.

## What the app does and does not do

|                    | With `fw-dev start`                    | Inside your program                                                                                 |
| ------------------ | -------------------------------------- | --------------------------------------------------------------------------------------------------- |
| The port           | The app listens at `port`              | Yours. While you develop, it has to be the one in `port`                                            |
| Ctrl+C and SIGTERM | The app stops                          | Yours. Call `close`                                                                                 |
| The log            | All of it, to standard output          | Warnings and errors, to standard error. For all of it: `createApp({ folder, log: process.stdout })` |
| Jobs               | Run                                    | Run, from the moment when `createApp` is done                                                       |
| `npx fw-dev state` | Answers                                | Cannot ask this app. [`/.ready`](./health.md) works                                                 |
| `npx fw-dev dev`   | Starts the app again after each change | Does not know your program. Start it again yourself                                                 |

- **All else stays as it is:** `resolve`, `migrate` and `check` work in the folder of the app.
- **While you develop,** the link that lets you in stands in the window of your program, after the first request to the app.
- **An error that nobody catches in your own code** ends the program, and the app with it.

## Start and stop

`createApp` is done when the app can answer. If it cannot start, it throws one error with everything that is wrong in `problems`, and leaves nothing open:

```ts
import { AppError, createApp } from "@unpublished/app";

try {
  const app = await createApp({ folder: import.meta.dirname, signal: AbortSignal.timeout(10_000) });
} catch (error) {
  if (error instanceof AppError) {
    console.error(error.problems.map(({ code, fix }) => `${code}: ${fix}`));
  }
  throw error;
}
```

**It waits for a database that is not there yet,** or that needs `migrate expand`, for as long as it takes. `signal` ends that, and then `createApp` throws the reason of the signal, which is no `AppError`.

`close` lets the requests that run end, stops the plugins and closes the database. After it, the app answers with 503. You can call it several times.

## What there is

| In `createApp` | Type          | Default                                | What it does                           |
| -------------- | ------------- | -------------------------------------- | -------------------------------------- |
| `folder`       | text          | needed                                 | The one with `app.config.json`         |
| `log`          | has `write`   | warnings and errors, to standard error | Gets each line of the [log](./logs.md) |
| `signal`       | `AbortSignal` | none                                   | Ends the start, and only that          |

| On the app                    | What it does                                                              |
| ----------------------------- | ------------------------------------------------------------------------- |
| `listener`                    | Answers a request of Node.js or Express                                   |
| `fetch(request, { address })` | Answers a `Request` with a `Response`. It never throws                    |
| `listen()`                    | Listens by itself, at `host` and `port`. Then Ctrl+C and SIGTERM close it |
| `close()`                     | Stops the app                                                             |

## Errors

| `code`                     | When                                                                | What to do                            |
| -------------------------- | ------------------------------------------------------------------- | ------------------------------------- |
| `app.not_started`          | The app cannot start                                                | Read `problems`                       |
| `app.not_stopped`          | It is closed, but something did not stop as it should               | Read `problems`                       |
| `server.cannot_listen`     | `listen`, and another program has the port                          | Choose another one in `core.port`     |
| `server.already_listening` | `listen` was called twice                                           | Call it once                          |
| `app.closed`               | `listen` after `close`                                              | Make a new app with `createApp`       |
| `server.sender_unknown`    | In the log: `fetch` got no address, and something counts by address | Give it the address of the connection |

## Coming from NestJS

| NestJS                                              | Here                              |
| --------------------------------------------------- | --------------------------------- |
| `NestFactory.create(AppModule)`                     | `createApp({ folder })`           |
| `new ExpressAdapter(server)`                        | `server.use(app.listener)`        |
| `app.enableShutdownHooks()`                         | `listen()` does it. Else, `close` |
| `NestFactory.createApplicationContext` for a script | Nothing yet                       |

## Related

- [Behind a proxy](./proxy.md) · [Is it running?](./health.md) · [Logs](./logs.md)
