# Clients and secrets

A singleton is made once for the whole app: a client for another program, with its key, or a connection that all requests share.

```ts title="services/pay-links.ts"
import { createHmac } from "node:crypto";
import { singleton } from "@unpublished/sdk";

/** In your app, this class comes from the package of the company that takes your payments. */
class PayLinks {
  readonly #key: string;

  constructor(key: string) {
    this.#key = key;
  }

  linkFor(invoice: string): string {
    const signature = createHmac("sha256", this.#key).update(invoice).digest("hex");
    return `https://pay.example.com/${invoice}?signature=${signature}`;
  }
}

export const payLinks = singleton("payLinks", {
  secrets: { key: "env:PAYMENT_KEY" },
  create: ({ key }) => new PayLinks(key.reveal()),
});
```

```ts title="routes/link.ts"
import { id, route } from "@unpublished/sdk";
import { payLinks } from "../services/pay-links.ts";

export const link = route("GET /invoices/:invoice/link", {
  params: { invoice: id("invoice") },
  async handle({ params, data, use }) {
    const invoice = await data.invoice.get(params.invoice);
    return { link: use(payLinks).linkFor(invoice.id) };
  },
});
```

Export it from a file in `services/`. `use` gives exactly what `create` returned, with its types.

## Secrets

`secrets` says where each one is, and never what it is:

| You write                     | The app reads                                 |
| ----------------------------- | --------------------------------------------- |
| `"env:PAYMENT_KEY"`           | The variable of this name, also one in `.env` |
| `"file:/run/secrets/payment"` | The file at this full path                    |

On your computer, write the variable into `.env`, which Git ignores:

```sh
echo "PAYMENT_KEY=only-for-this-computer" >> .env
```

- **One that is missing stops the start,** with its name and the file that wants it. So you hear of it before your customers do. `npx fw-dev check` does not look for secrets, and says which ones it left out.
- **`create` gets a wrapper.** Only `reveal()` gives the text, so a secret that somebody logs by accident is not shown.
- **Nobody else gets them.** A route or a job cannot ask for a secret. They use the client that has it.

## Something that has to open first

`create` can be `async`. Then `use` gives a promise, the same one for everybody. `close` runs when the app stops:

```ts title="services/export-log.ts"
import { open } from "node:fs/promises";
import { singleton } from "@unpublished/sdk";

export const exportLog = singleton("exportLog", {
  create: () => open("exports.log", "a"),
  close: (file) => file.close(),
});
```

```ts title="routes/log-export.ts"
import { route } from "@unpublished/sdk";
import { exportLog } from "../services/export-log.ts";

export const logExport = route("GET /exports/note", {
  roles: ["accountant"],
  async handle({ use }) {
    const file = await use(exportLog);
    await file.appendFile("Somebody asked for an export.\n");
    return "Noted.";
  },
});
```

A connection to Redis or to a message broker has the same form.

## When it is made and closed

- **It is made at the first use,** not when the app starts. A client that nobody uses is never made.
- **It has 10 seconds.** If `create` fails or takes longer, whoever asked gets the error, and the next use tries again.
- **Each server has its own.** What one keeps in memory, the others do not see.
- **It is closed last,** after the requests and jobs that could use it, and in the opposite order. `close` has 5 seconds.

**Keep nothing in it that belongs to one caller.** All companies share it. `create` gets no records and does not know who asked.

## Testing

A test needs no real key: `fake` puts something else in the place of the client, and then its secrets are not looked for.

```ts title="tests/link.test.ts"
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fake, testApp } from "@unpublished/testing";
import { payLinks } from "../services/pay-links.ts";

const app = await testApp(join(import.meta.dirname, ".."), {
  fakes: [fake(payLinks, { linkFor: (invoice) => `https://pay.example.com/${invoice}` })],
});

test("an invoice has a link to pay it", async () => {
  const company = await app.workspace();
  const ana = await company.member({ roles: ["accountant"] });
  const { id } = await ana.run("invoice.create", {
    customer: "Harbor",
    email: "harbor@example.com",
    total: { amount: "120.00", currency: "EUR" },
    due: "2026-02-01",
  });
  const answer = await ana.get(`/invoices/${id}/link`);
  assert.deepEqual(await answer.json(), { link: `https://pay.example.com/${id}` });
});
```

Every test that opens the app needs the fake, also one that never asks for a link. Without it, the variable has to be there, and a test does not read `.env`. So write the call of `testApp` once, in a file that all tests share.

## Options

| Option    | Type                               | Default | What it does                                                                                   |
| --------- | ---------------------------------- | ------- | ---------------------------------------------------------------------------------------------- |
| `create`  | function                           | needed  | Makes it. Gets each secret by its name in `secrets`, and returns an object or a promise of one |
| `secrets` | names with `"env:…"` or `"file:…"` | none    | Where each secret is. No secret can have the name `settings`, `log` or `measure`               |
| `close`   | function                           | none    | Runs when the app stops, and gets the thing itself, never a promise                            |

The name in front has letters, digits and `-`, 64 at most, and begins with a small letter. No service can have the same one.

`create` also gets `log`, which writes to the [log](../online/logs.md#your-own-lines), and [`measure`](../online/logs.md#measure-a-part-yourself). In a plugin, it gets `settings`, the settings of the plugin, and no `secrets`.

## Errors

| `code`                    | When                                                | What to do                                      |
| ------------------------- | --------------------------------------------------- | ----------------------------------------------- |
| `settings.secret_missing` | At the start: the variable or the file is not there | Set it. The message names it                    |
| `service.invalid`         | A wrong name, or `create` returned no object        | The message names the singleton                 |
| `service.taken`           | Two services or singletons have the same name       | Rename one                                      |
| `service.not_offered`     | `use` got a singleton that no file exports          | Export it from a file in `services/`            |
| `service.too_slow`        | `create` took more than 10 seconds                  | See whether the other program answers           |
| `service.closed`          | Something asked for it while the app stops          | Nothing. A job is tried again by another server |
| `service.close_failed`    | `close` gave an error or took more than 5 seconds   | Look at what it waits for                       |

## Coming from NestJS

| NestJS                                                     | Here                                         |
| ---------------------------------------------------------- | -------------------------------------------- |
| `{ provide: PAY, useFactory: …, inject: [ConfigService] }` | `singleton("payLinks", { secrets, create })` |
| `configService.getOrThrow("PAYMENT_KEY")`                  | `secrets: { key: "env:PAYMENT_KEY" }`        |
| `onModuleInit()`                                           | An `async` `create`, at the first use        |
| `onApplicationShutdown()`                                  | `close`                                      |
| `@Inject(PAY)`                                             | `use(payLinks)`                              |

## Related

- [Services](./services.md): code that works with records
- [Jobs](./jobs.md): the place for calls to other servers that must not get lost
- Reference: [`fw-dev check`](../reference/cli/check.md)
