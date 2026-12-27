# Tests

A test runs your real app on a real database, in the same process and without a port. There is nothing to put together: no module for tests, no mock of the database.

```ts title="tests/late.test.ts"
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { testApp } from "@unpublished/testing";

const app = await testApp(join(import.meta.dirname, ".."));

test("an accountant sees the invoices of their company, and nobody else does", async () => {
  const company = await app.workspace();
  const ana = await company.member({ roles: ["accountant"] });
  const invoice = {
    customer: "Harbor",
    email: "harbor@example.com",
    total: { amount: "120.00", currency: "EUR" },
    due: "2026-02-01",
  };
  const { id } = await ana.run("invoice.create", invoice);

  assert.equal((await ana.get("invoice", String(id)))["customer"], "Harbor");

  const eve = await (await app.workspace()).member({ roles: ["accountant"] });
  assert.equal((await eve.get(`/api/v1/invoices/${id}`)).status, 404);
  assert.equal((await company.stranger.get(`/api/v1/invoices/${id}`)).status, 401);
});
```

```sh
npm test
```

The examples use the invoices of [Getting started](../getting-started.md). `npm test` is the test runner of Node.js. It takes each file whose name ends with `.test.ts`.

- **Each `workspace()` is a new company.** So no test sees the records of another, and there is nothing to clean up.
- **Each file has a database of its own.** It is made from your schema and removed at the end.
- **Everybody is signed in** who comes from `member`, so a test needs no password.
- **Use invented data, never a copy of real records.** CI services keep the output of tests, and in a public repository everybody can read it.

## People

| You write                                   | You get                                                                      |
| ------------------------------------------- | ---------------------------------------------------------------------------- |
| `company.member({ roles: ["accountant"] })` | A new person with these roles, and with nothing more. `name` is possible too |
| `company.stranger`                          | Somebody who is not signed in                                                |
| `company.system`                            | The right to everything. For what has to be there before the test begins     |

## What they can do

| You write                                  | It does                                                                            | If it is refused                  |
| ------------------------------------------ | ---------------------------------------------------------------------------------- | --------------------------------- |
| `ana.get("/invoices/unpaid")`              | Calls an address, with `post`, `put`, `patch` and `delete` too. Gives a `Response` | The answer has the status         |
| `ana.post("/invoices", { body, headers })` | Sends `body` as JSON. A text or bytes go as they are                               | The same                          |
| `ana.run("invoice.create", input)`         | Runs an [action](../core/actions.md), and gives its output                         | It throws an `ActionError`        |
| `ana.tryRun("invoice.create", input)`      | The same                                                                           | It gives `{ ok: false, code, … }` |
| `ana.get("invoice", id)`                   | Reads one record                                                                   | It throws an `ActionError`        |
| `ana.find({ from: "invoice" })`            | Gives a list of all that this person may see                                       | It throws an `ActionError`        |
| `ana.page({ from: "invoice", limit: 20 })` | Gives `{ records, more, next }`                                                    | It throws an `ActionError`        |

A stranger has only the addresses, and `system` only the other five.

A refusal is worth a test of its own, because it is what nobody notices by hand:

```ts title="tests/refusals.test.ts"
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { testApp } from "@unpublished/testing";

const app = await testApp(join(import.meta.dirname, ".."));

test("an invoice needs a customer and a total", async () => {
  const ana = await (await app.workspace()).member({ roles: ["accountant"] });
  const answer = await ana.tryRun("invoice.create", { email: "harbor@example.com", due: "2026-02-01" });
  assert.partialDeepStrictEqual(answer, { ok: false, code: "input.invalid", fields: ["customer", "total"] });
});
```

## The clock

It stands still at `2026-01-05T09:00:00.000Z`, a Monday, until you move it. So `today()` and every saved time are the same in each run:

```ts
app.clock.set("2026-03-01T08:00:00Z");
```

## Jobs

No [job](../core/jobs.md) runs by itself. `settle` runs all that are due, and gives those that did not succeed:

```ts
assert.deepEqual(await app.settle(), []);
assert.deepEqual(await app.settle({ after: "7 days" }), []); // Moves the clock first.
```

## The log

`app.logged` has every line that your code wrote to the [log](../online/logs.md#your-own-lines), in order and as production has it:

```ts
assert.deepEqual(app.logged, [{ level: "info", text: "payment begins", values: { invoice: id } }]);
```

## Other servers

A test should call nobody outside. `fake` puts something in the place of a [service](../core/services.md) or a [singleton](../core/clients-and-secrets.md):

```ts
const app = await testApp(join(import.meta.dirname, ".."), {
  fakes: [fake(mail, { send: async (message) => void sent.push(message) })],
});
```

It holds for the whole file, with types from the real one. A method that you leave out ends with an error, so no test calls the real server by accident. [Jobs](../core/jobs.md#testing) has a whole example.

**Messages from others,** such as those of Stripe: `company.stranger.post("/stripe", { body, signed: true })` signs them for the signed route at this address.

## Errors in your code

A route that throws gives 500, as for a real caller. The test prints where it was and what the error says, as the window of `dev` does:

```text
The route GET /report failed: an error at routes/report.ts:3:20
  The error says: begin: expected a text
```

The answer has none of it, also in a test. A secret of the app is not printed.

**A test does not read `.env`.** The settings of the framework have values for tests. A secret that your own code names has to stand in the variables: `PAYMENT_KEY=for-tests npm test`. With a `fake` for the singleton, nobody asks for it.

## On which database

Tests use the server in `.env.tests.json`, which `create` has written. It is the one of `compose.yaml`, with an account that cannot read the data of your app. On another computer, such as in CI, name a file like it in `APP_TEST_SETUPS_FILE`:

```json
[
  {
    "engine": "postgres",
    "host": "127.0.0.1",
    "port": 5432,
    "database": "tests",
    "user": "tests",
    "password": "only-for-tests"
  }
]
```

The database has to be there and empty, and the account may make others beside it. With several servers in the list, `APP_TEST_SETUP=2` takes the second one. So an app that has to run on PostgreSQL and MariaDB runs its tests once on each.

## Errors

| `code` or message        | When                                             | What to do                                                                                                                                  |
| ------------------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `test.no_setup`          | There is no list of servers                      | After a clone, `npx fw-dev env create` makes `.env` and `.env.tests.json`. If only the second is missing, write it as above, or name a file |
| `test.unknown_role`      | `member` names a role that the app does not have | Correct the name                                                                                                                            |
| `conformance.not_empty`  | The database in the list has tables              | Name an empty one. Never that of your app                                                                                                   |
| Any `error …` of `check` | The app itself has a mistake                     | `npx fw-dev check` shows it without a test                                                                                                  |

## Coming from NestJS

| NestJS                                        | Here                              |
| --------------------------------------------- | --------------------------------- |
| `Test.createTestingModule({ … }).compile()`   | `testApp(folder)`                 |
| `overrideProvider(Mail).useValue({ … })`      | `fakes: [fake(mail, { … })]`      |
| `request(app.getHttpServer()).get("/…")`      | `ana.get("/…")`                   |
| A mock of the repository, or SQLite in memory | The real database                 |
| A token or a mocked guard, to be signed in    | `company.member({ roles })`       |
| `jest.useFakeTimers()`                        | `app.clock.set("…")`              |
| Emptying tables after each test               | Nothing. Take a new `workspace()` |

## Related

- [Jobs](../core/jobs.md#testing) · [Several companies](../data/companies.md#test-it) · [Developing](./developing.md)
- Reference: [`fw-dev env`](../reference/cli/env.md) · [`fw-dev check`](../reference/cli/check.md)
