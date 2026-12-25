# app

Runs an app inside a program of yours. The command `start` does the same for an app that is the whole program.

```ts
import { createApp } from "@unpublished/app";

const app = await createApp({ folder: "help-desk" });
await app.listen();
```

`createApp` loads the folder, opens the database and starts the plugins. If the app cannot start, it rejects with one `AppError` that has every problem in `problems`, and nothing is left open. Like `start`, it waits for a database that is not there yet. To limit that, pass a `signal`: `createApp({ folder, signal: AbortSignal.timeout(10_000) })`.

`listen` answers requests at the host and the port of the settings. `close` finishes the requests that run, stops the plugins and closes the database. After it, nothing of the app keeps your program alive.

**Inside a server that you have already,** hand in each request, and give back the answer. There is no need for `listen`:

```ts
const answer = await app.fetch(request, { address });
```

- `address` is that of the connection. The app counts tries to sign in for each address, so never pass one that whoever asks could have written. Is there a proxy in front? Pass the address of the proxy, and name it in `core.proxies`: then its `X-Forwarded-For` counts.
- Without an address, whatever is counted for each sender fails in production, and the log says `server.sender_unknown`. In development, the request counts as one from this computer.
- `fetch` never rejects. After `close` it answers with 503. If the `signal` of the request is aborted, the work behind it ends.
- In development, the app answers only requests for `localhost` with the port in `core.port`, so write the port of your server there. The first call of `fetch` writes the link that lets you in to standard error.

**It leaves your process alone.** It never ends it, and never writes to standard output. Only `listen` handles SIGTERM and SIGINT: the first one closes the app or joins a `close` that runs, a second one does not wait any longer, and `close` takes these handlers away again. Your own handlers stay as they are.

- **The log** goes to `log`, one line of JSON for each entry: `createApp({ folder, log: process.stdout })`. Without it, only warnings and errors are written, to standard error.
- **In development,** `listen` writes the link that lets you in to standard error, and warnings are written there too.
- **Mails to people,** such as the link to sign up or to choose a new password, are written to standard error as well, because no mail is sent yet. Whoever reads it can use these links, so do not collect it where others can read it.
- **An error in the code of the app or a plugin** that the framework called is caught and in the log. What such code throws later, in a timer of its own, reaches your process, as with every library.
- **While the code of plugins is loaded,** which takes a moment inside `createApp`, an error that nobody caught counts as theirs. Do not start other work at the same time that can throw.

Several apps can run in one program, also of the same folder. Each has its own settings and its own database connections. Node.js loads a file only once, so two apps of the same folder share what its code keeps outside of functions.
