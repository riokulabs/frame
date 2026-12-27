# Actions

An action is a change with a name. You write it once, and routes, jobs, tests and [REST](#over-rest) run the same code, with the same rights and the same line in the history.

```ts title="actions/extend.ts"
import { date, defineAction, refuse, target } from "@unpublished/sdk";

export const extend = defineAction("invoice.extend", {
  summary: "Give a customer more time to pay",
  input: { invoice: target("invoice"), due: date({ required: true }) },
  output: { due: date({ required: true }) },
  writes: ["invoice"],
  risk: "low",
  async run({ data }, { invoice, due }) {
    const { status } = await data.invoice.get(invoice, { lock: true });
    if (status === "paid") {
      refuse("This invoice is paid already.");
    }
    await data.invoice.update(invoice, { due });
    return { due };
  },
});
```

Export it from a file in `actions/`. The examples use the invoices of [Getting started](../getting-started.md).

**Do you need one?** A route with `writes` is an action already, with its own code and one address. Write an action when more than one place needs the change.

**You have some without writing any:** each collection has `create`, `update`, `delete` and `restore`, such as `invoice.create`.

## Who may run it

Nobody, until a role allows it:

```ts title="access/clerk.ts"
import { allow, defineRole } from "@unpublished/sdk";

export const clerk = defineRole("clerk", {
  grants: [allow("invoice.read"), allow("invoice.extend"), allow("invoice.extendByWeek")],
});
```

That right is enough for everything in `writes`. A clerk can move the date of an invoice, but only with this action, because `invoice.update` is not in the list. To read a record, a clerk needs the right to read it: an invoice that they may not see is 404 `data.not_found`.

## Run it

### Over REST

With the REST plugin, which each new app has, the action has an address: the plural of the collection, the ID and the verb.

```text
POST /api/v1/invoices/<id>/extend
{ "due": "2026-03-01" }
```

```json
{ "due": "2026-03-01" }
```

Without a `target` in the input, there is no ID in the address: `POST /api/v1/tickets/report`.

### From a route, a job or another action

Name it in `calls`, and start it with `run`:

```ts title="routes/week.ts"
import { id, route } from "@unpublished/sdk";

export const week = route("POST /invoices/:invoice/week", {
  params: { invoice: id("invoice") },
  action: "invoice.extendByWeek",
  writes: [],
  calls: ["invoice.extend"],
  async handle({ params: { invoice }, data, run }) {
    const { due } = await data.invoice.get(invoice);
    const later = Temporal.PlainDate.from(due).add({ days: 7 });
    return run("invoice.extend", { invoice, due: later.toString() });
  },
});
```

It is one change: if the route fails afterwards, nothing of the action is saved. Whoever calls the route needs both rights, here `invoice.extendByWeek` and `invoice.extend`.

### In a test

```ts title="tests/extend.test.ts"
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { testApp } from "@unpublished/testing";

const app = await testApp(join(import.meta.dirname, ".."));

test("a clerk gives more time, and only until the invoice is paid", async () => {
  const company = await app.workspace();
  const ana = await company.member({ roles: ["accountant"] });
  const ben = await company.member({ roles: ["clerk"] });
  const invoice = {
    customer: "Harbor",
    email: "harbor@example.com",
    total: { amount: "120.00", currency: "EUR" },
    due: "2026-02-01",
  };
  const open = await ana.run("invoice.create", invoice);
  const paid = await ana.run("invoice.create", { ...invoice, status: "paid" });

  const due = "2026-03-01";
  assert.deepEqual(await ben.run("invoice.extend", { invoice: open["id"], due }), { due });
  await assert.rejects(ben.run("invoice.extend", { invoice: paid["id"], due }), { code: "action.refused" });
});
```

## What `run` can rely on

- **The input is checked** before your code runs. A wrong one is 422 `input.invalid`, which names each field.
- **All of it is saved, or nothing.** An error or `refuse` undoes every change.
- **It changes only what `writes` names.** Anything else fails with `action.undeclared`, and nothing is saved. `"invoice.due"` allows one field, and `"invoice"` all of it.
- **It can run up to three times,** when two changes meet. So call no other server in it. Start a [job](./jobs.md) with `later`.
- **It has 5 seconds.**

**Write `await` before every call that changes something.** An action that ends while such a call still runs fails, and nothing is saved. For your own `async` functions, the framework cannot always see that. The rule [`no-floating-promises`](https://typescript-eslint.io/rules/no-floating-promises/) finds them.

## Saying no

`refuse("…")` ends the action with 409 and your sentence, of 200 characters at most. Whoever asked reads it. Any other error is a 500 without its text, and the log has the place in your code.

## Options

| Option    | Type                                             | Default         | What it does                                                                        |
| --------- | ------------------------------------------------ | --------------- | ----------------------------------------------------------------------------------- |
| `summary` | text                                             | needed          | What it does, in one sentence                                                       |
| `input`   | fields                                           | needed          | What it takes, `{}` for nothing. The types are those of [routes](./routes.md#input) |
| `output`  | fields                                           | needed          | What it gives back, `{}` for nothing. Anything else that you return is left out     |
| `run`     | function                                         | needed          | Your code                                                                           |
| `risk`    | `"low"`, `"risky"`, `"forbidden"`, or a function | needed          | See below                                                                           |
| `writes`  | list of collections or fields                    | only reads      | What it changes                                                                     |
| `calls`   | list of actions                                  | none            | The actions that it runs with `run`                                                 |
| `emits`   | list of events                                   | none            | The events that it emits with `emit`                                                |
| `runsAs`  | name of a role                                   | whoever runs it | Whose rights `data` has                                                             |
| `rounds`  | rules by name                                    | none            | How `round` and `divide` round amounts                                              |

The name is a collection, a dot and a verb: `"invoice.extend"`.

**`target("invoice")`** in the input is the record that the action is about. It is always needed. Use `id("invoice")` for any other record.

**`risk`** says how much can go wrong. `"low"` is the usual one. `"risky"` marks an action that somebody should look at twice, and does not stop anybody in the app. `"forbidden"` can be run by nobody. It can depend on the input: `risk: ({ input }) => (input.due > "2027" ? "forbidden" : "low")`.

## What `run` gets

`run(ctx, input)`: `input` has the values, and `ctx` the rest.

| Name              | What it is                                                                                                     | When              |
| ----------------- | -------------------------------------------------------------------------------------------------------------- | ----------------- |
| `data`            | The records                                                                                                    | Always            |
| `can`             | Whether they have a right: [`await can("invoice.read", "email")`](../people/roles.md#ask-what-they-may-do)     | Not with `runsAs` |
| `use`             | Gives a [service](./services.md)                                                                               | Always            |
| `log`             | Writes to the [log](../online/logs.md#your-own-lines), also if nothing is saved in the end                     | Always            |
| `measure`         | [Runs a function, and says how long it took](../online/logs.md#measure-a-part-yourself) if the request is slow | Always            |
| `run`             | Runs another action in the same transaction                                                                    | With `calls`      |
| `later`           | Starts a job once the change is saved                                                                          | Always            |
| `emit`            | Says that something has happened to a record                                                                   | With `emits`      |
| `newId`           | A new ID, the same in each try                                                                                 | Always            |
| `now`             | When it began, as an ISO text                                                                                  | Always            |
| `round`, `divide` | Exact amounts, by a rule in `rounds`                                                                           | With `rounds`     |
| `settings`        | The settings of the plugin                                                                                     | In a plugin       |

## Errors

| Status | `code`                  | When                                                                                |
| ------ | ----------------------- | ----------------------------------------------------------------------------------- |
| 403    | `access.denied`         | No role allows it. `action` names the one that is missing, if another one called it |
| 404    | `data.not_found`        | There is no such record, or whoever asks may not see it                             |
| 409    | `action.refused`        | Your code called `refuse`                                                           |
| 409    | `action.forbidden`      | `risk` says that nobody may do this                                                 |
| 412    | `data.version_conflict` | Somebody else changed the record first                                              |
| 422    | `input.invalid`         | A value is wrong. `faults` names each one                                           |
| 500    | `action.failed`         | Your code threw an error                                                            |
| 500    | `action.undeclared`     | It changed something that `writes` does not name, or ran what `calls` does not      |
| 500    | `action.too_deep`       | Actions run each other more than 8 deep                                             |
| 503    | `action.too_slow`       | It took more than 5 seconds                                                         |

**At the start,** `action.invalid_definition`, `action.duplicate_name`, `action.unknown_write` and `action.unknown_call` name each mistake with its file.

## Related

- [Hooks](./hooks.md): code that runs before an action
- [Services](./services.md): code without a name for roles and the history
- [Routes](./routes.md#changing-data): a change with an address of its own
- Reference: [Log events](../reference/log-events.md)
