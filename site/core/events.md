# Events

An event says that something has happened to a record: an invoice was created, changed or disputed. `on` says which [job](./jobs.md) follows, wherever the change came from: a route, REST, a command or another job.

```ts title="jobs/new-date.ts"
import { id, job, on } from "@unpublished/sdk";
import { chat } from "../services/chat.ts";

export const tellOfNewDate = job("invoice.tellOfNewDate", {
  input: { invoice: id("invoice", { required: true }) },
  runsAs: "messenger",
  async run({ input, data, use }) {
    const { customer, due } = await data.invoice.get(input.invoice);
    await use(chat).say(`${customer} has to pay by ${due}.`);
  },
});

export const afterUpdate = on("invoice.updated", ({ event, later }) => {
  if (event.changed.includes("due")) {
    later(tellOfNewDate, { invoice: event.record });
  }
});
```

Export both from a file in `jobs/`. The change and the job are saved together, so a crash in between loses nothing, and there is no message for a change that was never saved.

**The function of `on` may do nothing but call `later`.** It runs again if the change is tried again, and `check` and the start call it with an event that they made up, to see which jobs it starts. So count and log in the job.

The examples use the invoices of [Getting started](../getting-started.md), these two roles, and this service, which writes into the chat of the team:

```ts title="access/messenger.ts"
import { allow, defineRole } from "@unpublished/sdk";

/** No person has this one. */
export const messenger = defineRole("messenger", {
  grants: [allow("invoice.read", { fields: ["customer", "due", "status"] })],
});
```

```ts title="access/office.ts"
import { allow, defineRole } from "@unpublished/sdk";

export const office = defineRole("office", {
  grants: [allow("invoice.read"), allow("invoice.create"), allow("invoice.update"), allow("invoice.dispute")],
});
```

```ts title="services/chat.ts"
import { service } from "@unpublished/sdk";

export const chat = service("chat", () => ({
  async say(text: string) {
    const answer = await fetch("https://chat.example.com/hooks/invoices", { method: "POST", body: text });
    if (!answer.ok) {
      throw new Error(`The chat did not take it: ${answer.status}`);
    }
  },
}));
```

## Which events there are

**Every collection has four,** with nothing to write for them:

| Event              | When                                          |
| ------------------ | --------------------------------------------- |
| `invoice.created`  | A record is new                               |
| `invoice.updated`  | At least one field has another value          |
| `invoice.deleted`  | It went into the [trash](../data/deleting.md) |
| `invoice.restored` | It came back from there                       |

Each comes once for each record in a change, however often your code saved it meanwhile. A record that is made and deleted in the same change has none, and neither has a [migration](../data/migrations.md).

**A step of a [state](../data/states.md)** has the event that its `event` names, such as `offer.accepted`.

**Your own** are for what the four do not say. Name them in `emits`, and call `emit`:

```ts title="routes/dispute.ts"
import { id, route } from "@unpublished/sdk";

export const dispute = route("POST /invoices/:invoice/dispute", {
  params: { invoice: id("invoice") },
  action: "invoice.dispute",
  writes: [],
  emits: ["invoice.disputed"],
  handle: ({ params, emit }) => emit("invoice.disputed", params.invoice),
});
```

```ts title="jobs/disputed.ts"
import { id, job, on } from "@unpublished/sdk";
import { chat } from "../services/chat.ts";

export const tellOfDispute = job("invoice.tellOfDispute", {
  input: { invoice: id("invoice", { required: true }) },
  runsAs: "messenger",
  async run({ input, data, use }) {
    const { customer } = await data.invoice.get(input.invoice);
    await use(chat).say(`${customer} does not agree with an invoice.`);
  },
});

export const afterDispute = on("invoice.disputed", ({ event, later }) => {
  later(tellOfDispute, { invoice: event.record });
});
```

The name is a collection of your app, a dot and a word of your own. The second value is the ID of the record. An event carries nothing else: a job that needs more reads the record.

`emit` is there in a route, an [action](./actions.md) and a job, each with `writes`.

## What `on` gets

`on` takes one name, or a list of up to 20. The function gets `later` and `event`:

| `event.`  | What it is                                                                                |
| --------- | ----------------------------------------------------------------------------------------- |
| `name`    | Such as `"invoice.updated"`                                                               |
| `record`  | The ID of the record                                                                      |
| `version` | The version that the record has now                                                       |
| `at`      | When it happened, as an ISO text                                                          |
| `changed` | The names of the fields that changed, sorted. Empty for a step and for events of your own |

**The function only decides which jobs start.** It runs while the change is saved, so it has no `data`, calls no server and cannot be `async`. If it throws, nothing is saved, and the caller gets 500 `action.failed`. Everything that takes time or can fail belongs into the job.

## Whose rights the job has

Without `runsAs`, the job has the rights of the person who made the change. Perhaps they may not read what the job needs, and nobody is signed in when another program has [signed](./routes.md#who-may-call-it) the message. If they may not even read the record that the job takes, their change is refused with 404. So a job that follows an event mostly has a [role of its own](./jobs.md#whose-rights-it-has).

## What to know before you rely on it

- **A job reads the record as it is then,** and not as it was. If two changes follow each other quickly, both jobs may see the second one. So look first whether there is still something to do.
- **There is no order.** Two jobs can overtake each other. `event.version` says which change was the later one.
- **After `deleted`, the job cannot read the record any more:** `data.get` ends with `data.not_found`. It has the ID.
- **A job can change the record too,** and so start itself again. Ask `changed` for the field that you mean. A circle ends by itself after 32 rounds, with `job.too_many`.

## Test it

No job runs by itself in a test. `settle` runs them all:

```ts title="tests/events.test.ts"
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fake, testApp } from "@unpublished/testing";
import { chat } from "../services/chat.ts";

const said: string[] = [];
const app = await testApp(join(import.meta.dirname, ".."), {
  fakes: [
    fake(chat, {
      async say(text) {
        said.push(text);
      },
    }),
  ],
});

test("the team hears of a new date and of a dispute, and of nothing else", async () => {
  const ana = await (await app.workspace()).member({ roles: ["office"] });
  const { id } = await ana.run("invoice.create", {
    customer: "Harbor",
    email: "harbor@example.com",
    total: { amount: "120.00", currency: "EUR" },
    due: "2026-02-01",
  });
  await ana.run("invoice.update", { id, email: "office@example.com", version: 1 });
  await ana.run("invoice.update", { id, due: "2026-03-01", version: 2 });
  assert.equal((await ana.post(`/invoices/${id}/dispute`)).status, 204);

  assert.deepEqual(await app.settle(), []);
  assert.deepEqual(said, ["Harbor has to pay by 2026-03-01.", "Harbor does not agree with an invoice."]);
});
```

## Limits

| What                                    | Limit  |
| --------------------------------------- | ------ |
| Names in one `on`                       | 20     |
| Jobs that follow one event              | 10     |
| Jobs that follow all events of a change | 10,000 |

## Errors

| `code`                 | When                                                                           | What to do                                     |
| ---------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------- |
| `job.unknown_event`    | At the start: nothing in the app has this event. The message names the closest | Correct the name, or name the event in `emits` |
| `action.invalid_event` | At the start: a name in `emits` has another form, or is one of the four        | A collection of your app, a dot and your word  |
| `action.undeclared`    | `emit` with a name that is not in `emits`                                      | Add it there                                   |
| `action.failed`        | The function in `on` threw an error or was `async`. The log names the file     | Move that work into the job                    |
| `job.needs_role`       | Nobody is signed in, and the job has no `runsAs`                               | Give it a role                                 |

## Coming from NestJS

| NestJS                                          | Here                                                         |
| ----------------------------------------------- | ------------------------------------------------------------ |
| `EventEmitterModule`, `emit("invoice.paid", …)` | `emits` and `emit`                                           |
| `@OnEvent("invoice.paid")`                      | `on("invoice.paid", …)` and a job                            |
| An error in a listener                          | The job is tried again, on any server                        |
| Events of the ORM, such as `@AfterUpdate()`     | `on("invoice.updated", …)`                                   |
| An outbox and a relay to Kafka or RabbitMQ      | Built in for jobs. For another program, call it from the job |
| A payload                                       | The ID. The job reads the rest with its own rights           |

## Related

- [Jobs](./jobs.md): tries, rights, failed jobs
- [Hooks](./hooks.md): code before a change, which can refuse it
- [Live updates](./routes.md#live-updates): tell a page that is open in a browser
