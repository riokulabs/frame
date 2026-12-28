# Hooks

A hook runs before an action, also before one that you did not write, such as `invoice.create`. It can say no, or change the input.

```ts title="hooks/open-limit.ts"
import { defineHook, refuse } from "@unpublished/sdk";

export const openLimit = defineHook("app.open-limit", {
  on: "invoice.create",
  at: "before",
  async run({ data }, { input }) {
    const open = await data.invoice.count({ customer: String(input["customer"]), status: "open" });
    if (open >= 3) {
      refuse("This customer has three open invoices already.");
    }
  },
});
```

Export it from a file in `hooks/`. Whoever creates a fourth invoice over REST now hears 409 with this sentence:

```json
{ "title": "This customer has three open invoices already.", "status": 409, "hook": "app.open-limit" }
```

## When it runs, and when not

**A hook belongs to the action, not to the record.** This is the most important thing to know about it:

| The invoice is created by                                 | The hook on `invoice.create` |
| --------------------------------------------------------- | ---------------------------- |
| REST: `POST /api/v1/invoices`                             | Runs                         |
| `run("invoice.create", …)` in a route, a job or an action | Runs                         |
| `data.invoice.create(…)` in your own route, job or action | **Does not run**             |

So a rule that has to hold everywhere needs more than a hook. Create the record with `run` in your own code too, or put the rule into a [service](./services.md) that all of it uses.

A route with `writes` is an action as well. A hook on its name, such as `on: "invoice.settle"`, runs before it, and gets `params`, `query` and `body` as one input.

**Two requests at the same moment** can both pass the hook above, because each counts before the other one has saved. If that must never happen, a hook is the wrong place. Check it in an action of your own that locks a record first, or let the database refuse it, with a field that is `unique`.

## Change the input

Return `{ input }` with all fields, the changed ones and the others:

```ts title="hooks/small-letters.ts"
import { defineHook } from "@unpublished/sdk";

export const smallLetters = defineHook("app.small-letters", {
  on: "invoice.create",
  at: "before",
  async run(_ctx, { input }) {
    return { input: { ...input, email: String(input["email"]).toLowerCase() } };
  },
});
```

The new input is checked like the one from the caller. If it is wrong, the action fails with 500 `action.hook_failed`. A hook cannot choose another record, or the ID of a new one.

`input` has no types of its own, because a hook can stand on any action. It has been checked, so `String(…)` is safe for a field that is a text and is needed.

## In which order

Hooks on the same action run one after another, by their IDs in the alphabet. `before` and `after` name others that have to come later or earlier:

```ts
defineHook("app.check-address", { on: "invoice.create", at: "before", after: ["app.small-letters"], run });
```

## Whose rights it has

Those of whoever runs the action. With `runsAs` in the action, those of that role. A hook only reads: `data` has no `create` or `update`.

This matters for the limit above: somebody who sees only their own invoices counts only those.

## Testing

```ts title="tests/open-limit.test.ts"
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { testApp } from "@unpublished/testing";

const app = await testApp(join(import.meta.dirname, ".."));

test("a customer has three open invoices at most", async () => {
  const company = await app.workspace();
  const ana = await company.member({ roles: ["accountant"] });
  const invoice = {
    customer: "Harbor",
    email: "Harbor@Example.com",
    total: { amount: "120.00", currency: "EUR" },
    due: "2026-02-01",
  };
  const { id } = await ana.run("invoice.create", invoice);
  assert.equal((await ana.get("invoice", String(id)))["email"], "harbor@example.com");

  await ana.run("invoice.create", invoice);
  await ana.run("invoice.create", invoice);
  await assert.rejects(ana.run("invoice.create", invoice), { code: "action.refused" });
});
```

## Options

| Option     | Type          | Default | What it does                                                                               |
| ---------- | ------------- | ------- | ------------------------------------------------------------------------------------------ |
| `on`       | text          | needed  | The name of one action. For two actions, write two hooks                                   |
| `at`       | `"before"`    | needed  | When it runs. There is only this one so far                                                |
| `run`      | function      | needed  | Your code. It returns nothing, or `{ input }`                                              |
| `before`   | list of IDs   | none    | Hooks that run after this one                                                              |
| `after`    | list of IDs   | none    | Hooks that run ahead of this one                                                           |
| `optional` | `true`        | `false` | If the hook fails, the action goes on without it. Never for a hook that is there to say no |
| `rounds`   | rules by name | none    | How `round` and `divide` round amounts                                                     |

The ID in front is `app`, a dot, and small letters, digits and hyphens: `"app.open-limit"`. In a [plugin](../plugins/hooks-and-jobs.md), the key of the plugin stands in place of `app`.

## What `run` gets

`run(ctx, { input })`:

| Name                      | What it is                                                                                                                  |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `input`                   | The input of the action, checked. After other hooks: theirs                                                                 |
| `ctx.data`                | The records, to read only                                                                                                   |
| `ctx.can`                 | Whether they have a right: [`await can("invoice.read", "email")`](../people/roles.md#ask-what-they-may-do). Not in a plugin |
| `ctx.use`                 | Gives a [service](./services.md)                                                                                            |
| `ctx.log`                 | Writes to the [log](../online/logs.md#your-own-lines)                                                                       |
| `ctx.now`                 | When the action began, as an ISO text                                                                                       |
| `ctx.round`, `ctx.divide` | Exact amounts, by a rule in `rounds`                                                                                        |
| `ctx.settings`            | In a plugin, its settings                                                                                                   |

It has 2 seconds.

## Errors

| `code`                | When                                                                                           |
| --------------------- | ---------------------------------------------------------------------------------------------- |
| `action.refused`      | The hook called `refuse`. 409, and `hook` has its ID                                           |
| `action.hook_failed`  | It threw an error, took more than 2 seconds, or returned something else than `{ input }`. 500  |
| `action.invalid_hook` | At the start: a wrong ID, an action that is not there, or an order that goes round in a circle |

`return false` does not refuse anything. It is a failure, so that nobody takes it for a no.

## Something should follow the change

A hook runs before. For what comes after, such as a mail, start a job [after an event](./jobs.md#after-an-event): it also follows a change that `data` made.

## Coming from NestJS

| NestJS or TypeORM                      | Here                                                                  |
| -------------------------------------- | --------------------------------------------------------------------- |
| An interceptor or a pipe for one route | A hook on its action                                                  |
| `@BeforeInsert()`, a subscriber        | A hook, but only for actions, see [above](#when-it-runs-and-when-not) |
| `@AfterInsert()`, `@OnEvent()`         | `on("invoice.created", …)`                                            |

## Related

- [Actions](./actions.md)
- [Jobs](./jobs.md#after-an-event)
