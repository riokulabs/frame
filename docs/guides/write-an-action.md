<!-- A test runs the commands on this page, so review a change here like code. -->

# Write and run an action

> **There is a newer page about this:** [Actions](../../site/core/actions.md).

An action is the only way to change data. Your description already gives you some, such as `customer.create`. Here you write one yourself: somebody at the help desk takes a call and adds the customer, and the email address is always kept in small letters. Then you run it, and see what the framework does with two common mistakes.

A test follows this page from top to bottom, so it stays true.

## What does not work yet

- **This page starts no app.** The file `run-action.ts` calls the action, and a list in memory stands in for the database. It takes any field, also one that a customer does not have. In an app that runs, the same action saves in the database, and people call it over HTTP. [Start the help desk](../../tests/support/first-start/README.md) shows how to sign in and send a request.
- **Using a service of a plugin.** An action cannot do this yet. It can create a record, change one, [delete one](#8-delete-a-record), [find records](#7-find-records), take a step of its state, such as `ctx.data.ticket.close(id)`, and tell others with `ctx.emit`. This page runs only an action that creates one.

## Before you begin

Follow [Say who may do what](./who-may-do-what.md) first, and go on in its folder `help-desk`. If your clone is older than this page, run `git pull` in `frame`, then its install and build commands again. The new files are also in [`tests/fixtures/guide-actions/`](../../tests/fixtures/guide-actions).

## 1. Write the action

`actions/register.ts`:

```ts
import { defineAction, string } from "@unpublished/sdk";

export const register = defineAction("customer.register", {
  summary: "Add a customer who called",
  input: { name: string({ required: true, max: 120 }), email: string({ required: true, max: 200 }) },
  output: {},
  writes: ["customer"],
  risk: "low",
  async run(ctx, input) {
    await ctx.data.customer.create({ name: input.name, email: input.email.toLowerCase() });
    return {};
  },
});
```

[Describe your data](./describe-your-data.md#5-write-an-action-of-your-own) explains the keys. New here is `run`, the work itself:

- `input` has been checked already. A name that is missing or too long never gets here.
- `ctx.data.customer` gives you a collection by its name, and `create` adds a record to it.
- What `run` returns is the answer, with the fields of `output`. Here there are none.

An action happens as a whole or not at all. If something in it fails, nothing of it is saved.

## 2. Say who may use it

Nobody may use a new action until a role allows it:

`access/phone.ts`:

```ts
import { allow, defineRole } from "@unpublished/sdk";

export const phone = defineRole("phone", {
  grants: [allow("customer.register")],
});
```

`customer.create` is not in the list, and need not be. Whoever has this role can add a customer only in the way that your action does it. What the action may change stands in `writes`.

## 3. Run it

This file lets three requests come in: from Ana, who has the role `phone`, from Ana without an email address, and from Tom, a customer.

You need not understand the file. It does what the framework will do by itself later.

`run-action.ts`:

```ts
import { makeRunner, type RunnerOptions } from "@unpublished/actions";
import { inWords, warningInWords } from "@unpublished/kernel";
import { prepareApp } from "@unpublished/runtime";

const prepared = await prepareApp(import.meta.dirname, {}, { outside: false });
if (!prepared.ok) {
  process.stderr.write(prepared.problems.map(inWords).join(""));
  process.exit(1);
}
const { app, model, actions, run, hooks, ruleOf, everywhere, warnings } = prepared.value;
process.stderr.write(warnings.map(warningInWords).join(""));

const ana = { member: "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e01", roles: ["phone"] };
const tom = { member: "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e02", roles: ["customer"] };

/** Stands in for the database. An action that fails leaves nothing in it. */
const saved: object[] = [];
const memory = {
  at: (workspaceId: string, work: (at: object) => unknown) => work({ workspaceId }),
  attempt: async (workspaceId: string, work: (attempt: object) => Promise<unknown>) => {
    const written: object[] = [];
    const create = async (values: object) => {
      written.push(values);
    };
    const part = () => ({ data: () => ({ create }), repeated: false });
    const begin = () => ({ part, changed: () => [], end: async () => undefined });
    const answer = await work({ at: { workspaceId }, begin });
    saved.push(...written);
    return answer;
  },
};
const made = makeRunner({
  actions,
  model,
  plugins: app.plugins.map(({ key }) => key),
  run,
  hooks,
  access: { ruleOf, everywhere },
  principalsOf: async (_at: object, { member }: { member: string }) =>
    [ana, tom].filter((person) => person.member === member).map((person) => ({ kind: "member", ...person })),
  contextOf: () => ({}),
  report: ({ error }: { error: unknown }) => console.log(`  Report: ${error instanceof Error ? error.message : error}`),
  data: memory,
} as unknown as RunnerOptions);

if (made.ok) {
  const mia = { name: "Mia", email: "Mia@Example.com" };
  for (const [who, { member }, input] of [
    ["Ana", ana, mia],
    ["Ana, without an address", ana, { name: "Mia" }],
    ["Tom", tom, mia],
  ] as const) {
    console.log(`${who}:`);
    const asker = { kind: "member", member } as const;
    const request = { workspaceId: "acme", asker, cause: "request", action: "customer.register", input } as const;
    const answer = await made.runner.runAction(request);
    console.log(answer.ok ? "  Done." : `  ${answer.code}: ${answer.message} ${answer.fields ?? ""}`.trimEnd());
  }
  console.log("Saved:", saved);
}
process.exit(0);
```

```sh
node run-action.ts
```

```text
warning access.wide_child
  "customer" can read a ticket whose requester it may not read: a record of customer.
  Where: access/roles.ts: customer: grants[0]
  Fix: add `record.requester.isReadable()` to the condition, with `and` if there is one already.
Ana:
  Done.
Ana, without an address:
  input.invalid: The input does not fit the action. email
Tom:
  access.denied: You may not do this.
Saved: [ { name: 'Mia', email: 'mia@example.com' } ]
```

The warning is the one from the page before. One customer is there, with small letters in the address. The second request never reached your code, and neither did Tom's.

## 4. Forget to wait

`create` takes a moment, so the action has to wait for it with `await`. Leave that word out:

`actions/register.ts`:

```ts
import { defineAction, string } from "@unpublished/sdk";

export const register = defineAction("customer.register", {
  summary: "Add a customer who called",
  input: { name: string({ required: true, max: 120 }), email: string({ required: true, max: 200 }) },
  output: {},
  writes: ["customer"],
  risk: "low",
  async run(ctx, input) {
    ctx.data.customer.create({ name: input.name, email: input.email.toLowerCase() });
    return {};
  },
});
```

```sh
node run-action.ts
```

```text
warning access.wide_child
  "customer" can read a ticket whose requester it may not read: a record of customer.
  Where: access/roles.ts: customer: grants[0]
  Fix: add `record.requester.isReadable()` to the condition, with `and` if there is one already.
Ana:
  Report: customer.register ended while a call of ctx still ran: ctx.data.customer.create. Write await before each call.
  action.failed: The action failed, and nothing was saved. Tell the operator the number.
Ana, without an address:
  input.invalid: The input does not fit the action. email
Tom:
  access.denied: You may not do this.
Saved: []
```

The action ended before the customer was there. The framework notices that and saves nothing. The person hears only that it failed. What was wrong stands in the report, which is for you.

**It does not always notice this for a function of your own.** Suppose that you write `addCustomer();` or `checkAddress();`, with no `await` in front, and the function is `async`:

- The action may answer that all went well, although the customer was never added, or although your check would have refused.
- If the function fails before the action is saved, the action fails with `action.failed`, and nothing is saved. If it fails later, **what is saved stays**, and the person never hears of it.

Nobody else notices. The log has `app.not_awaited`, with the number of the request, the action and the place in your code.

So write `await` before each call of an `async` function. The rule [`no-floating-promises`](https://typescript-eslint.io/rules/no-floating-promises/) of typescript-eslint finds the places where it is missing.

## 5. Change more than you said

Put the `await` back, and leave out `writes`:

`actions/register.ts`:

```ts
import { defineAction, string } from "@unpublished/sdk";

export const register = defineAction("customer.register", {
  summary: "Add a customer who called",
  input: { name: string({ required: true, max: 120 }), email: string({ required: true, max: 200 }) },
  output: {},
  risk: "low",
  async run(ctx, input) {
    await ctx.data.customer.create({ name: input.name, email: input.email.toLowerCase() });
    return {};
  },
});
```

```sh
node run-action.ts
```

```text
warning access.wide_child
  "customer" can read a ticket whose requester it may not read: a record of customer.
  Where: access/roles.ts: customer: grants[0]
  Fix: add `record.requester.isReadable()` to the condition, with `and` if there is one already.
Ana:
  Report: customer.register writes customer, and its definition does not say so. Add "customer" to writes.
  action.undeclared: The action did something that its definition does not name. Nothing was saved. Tell the operator the number.
Ana, without an address:
  input.invalid: The input does not fit the action. email
Tom:
  access.denied: You may not do this.
Saved: []
```

Again nothing is saved. So whoever reads the head of an action can rely on it: it changes nothing else.

Put it right again:

`actions/register.ts`:

```ts
import { defineAction, string } from "@unpublished/sdk";

export const register = defineAction("customer.register", {
  summary: "Add a customer who called",
  input: { name: string({ required: true, max: 120 }), email: string({ required: true, max: 200 }) },
  output: {},
  writes: ["customer"],
  risk: "low",
  async run(ctx, input) {
    await ctx.data.customer.create({ name: input.name, email: input.email.toLowerCase() });
    return {};
  },
});
```

## 6. Let the editor find a wrong name

Node.js runs your files without looking at their types, so a misspelled name shows only when the action runs. TypeScript finds it while you write, once it knows your collections and their fields. Two files are needed.

`tsconfig.json`:

```json
{
  "compilerOptions": {
    "module": "nodenext",
    "target": "es2024",
    "types": ["node"],
    "strict": true,
    "noEmit": true,
    "allowImportingTsExtensions": true
  },
  "include": ["**/*.ts", ".types/**/*"]
}
```

Keep `.types/**/*` as it stands. With `.types` alone, TypeScript passes over the folder, finds no mistake in any name, and does not say so.

`types.ts`:

```ts
import { inWords } from "@unpublished/kernel";
import { writeTypes } from "@unpublished/runtime";

const outcome = await writeTypes(import.meta.dirname);
if (!outcome.ok) {
  process.stderr.write(outcome.problems.map(inWords).join(""));
  process.exit(1);
}
console.log(outcome.value.written ? "The types are new." : "The types were up to date.");
```

`writeTypes` reads the files in `schema/` and writes your collections and their fields to `.types/app.d.ts`. It runs none of your code, and Git leaves the folder out. In development, `runApp` does the same at each start of the app, also when an action has a mistake. While the app is not started, run it again after each change in `schema/`:

```sh
node types.ts
```

```text
The types are new.
```

Now let TypeScript look at the whole app:

```sh
npx tsc && echo "No mistake."
```

```text
No mistake.
```

Misspell the collection:

`actions/register.ts`:

```ts
import { defineAction, string } from "@unpublished/sdk";

export const register = defineAction("customer.register", {
  summary: "Add a customer who called",
  input: { name: string({ required: true, max: 120 }), email: string({ required: true, max: 200 }) },
  output: {},
  writes: ["customer"],
  risk: "low",
  async run(ctx, input) {
    await ctx.data.custmer.create({ name: input.name, email: input.email.toLowerCase() });
    return {};
  },
});
```

```sh
npx tsc && echo "No mistake."
```

```text
actions/register.ts(10,20): error TS2551: Property 'custmer' does not exist on type 'Data'. Did you mean 'customer'?
```

The message names the one that is closest. An editor that knows TypeScript, such as VS Code, underlines the word as you type it. It does the same for a wrong name of a field, such as `create({ nmae: input.name })`, for a value of the wrong type, and for a field that is needed and missing. Put the right name back:

`actions/register.ts`:

```ts
import { defineAction, string } from "@unpublished/sdk";

export const register = defineAction("customer.register", {
  summary: "Add a customer who called",
  input: { name: string({ required: true, max: 120 }), email: string({ required: true, max: 200 }) },
  output: {},
  writes: ["customer"],
  risk: "low",
  async run(ctx, input) {
    await ctx.data.customer.create({ name: input.name, email: input.email.toLowerCase() });
    return {};
  },
});
```

## 7. Find records

The list in memory on this page cannot find anything, so try this in [an app that runs](../../tests/support/first-start/README.md). `ctx.data.customer` has five ways to look:

| Call                                | Gives                                                                             |
| ----------------------------------- | --------------------------------------------------------------------------------- |
| `exists({ email: input.email })`    | `true` or `false`                                                                 |
| `findOne({ email: input.email })`   | The first record with these values, or `undefined`                                |
| `find({ sort: ["name"] })`          | `records`, all of them. With `limit: 5` five, and `more` says if there are others |
| `count({ city: "Bremen" })`         | How many there are. `count()` counts all                                          |
| `sum("credit", { city: "Bremen" })` | The sum of a field with numbers, as a text with every digit                       |

Write `await` before each of them.

- **An action finds only what the person may read.** If a record is hidden from them, `findOne` gives `undefined` and `find` leaves it out, as if it were not there.
- **`exists` never says `false` about something hidden.** Whoever may not read all customers gets `access.denied`, and nothing is saved. `findOne` and `find` do the same with `{ certain: true }` as the second argument.
- **Two requests at the same moment can both find nothing,** and then both add the customer. Only a field with `"unique": true` stops that, and so far only a field of a new collection can be unique: `migrate plan` refuses it for one that exists already ([issue 269](https://github.com/riokulabs/frame/issues/269)).
- **`null` is no value to look for.** The action fails with it.

**A list is complete, or there is an error.** Without a `limit`, `find` gives all records, up to 10,000 in one answer with everything that they bring along. If there are more, it fails with `data.query_too_large` and gives none. For a long list there is `for await (const customer of ctx.data.customer.each({}))`, which takes one after another, and for a total there is `sum`.

**A record can bring along what it points to.** `ctx.data.invoice.get(id, { include: { project: { include: { customer: true } } } })` gives the invoice, its project and the customer of that in one call. `findOne` takes the same as its second argument, and `find` in its question. It goes three relations deep.

- **`true` brings every field.** `{ select: ["name"] }` in its place brings only this one.
- **What the person may not see is `{ unavailable: true }`,** and so is a record that is gone. The editor makes you ask for it first: `if (project !== null && !("unavailable" in project))`.
- **From the other side, it is a list.** `ctx.data.customer.get(id, { include: { projects: true } })` gives all projects of this customer as `records`. The name is the `plural` of their collection. If two relations of one collection lead to the same one, or one leads to its own collection, give it a name in the schema file: `"inverse": "children"`.
- **To save the link again, give its ID,** `project.id`, and not the whole record.

## 8. Delete a record

`await ctx.data.ticket.delete(id)` moves a ticket into the trash. `writes` has to name the whole collection: `writes: ["ticket"]`. `await ctx.run("ticket.restore", { id })` brings it back within 30 days, with what went along and with the links that are still free. `calls` has to name it. After 30 days the app removes it for good, by itself, in the night. Its ID stays taken.

What happens to the records that point to it stands in the schema, as `onDelete` of each relation:

| `onDelete` | What happens to a record that points to the ticket                 |
| ---------- | ------------------------------------------------------------------ |
| `cascade`  | It is deleted too, with what points to it                          |
| `unlink`   | It stays, and its relation is empty                                |
| `restrict` | The ticket stays: `data.in_use` names the collection of the record |

- **Name what goes along too:** `writes: ["ticket", "task"]`. Otherwise, whoever calls the action needs the right `task.delete`, also if the ticket has no task.
- **A migration in between is no problem.** A field that you removed is left out. A new one gets the value with which the migration filled the others, or else its default. If it is required and has neither, the answer is `data.conflict`, and the ticket stays in the trash.
- **Whoever sees a ticket only because of what points to it cannot restore it.** An example is a role that may read the tickets with a task of its own. The tasks lie in the trash too, so the answer is `data.not_found`. Somebody with another right can restore it.
- **Nobody deletes what they have not seen.** If your code read the ticket with `get`, `find`, `findOne` or `each`, and somebody else changed it since, the answer is `data.version_conflict` and nothing is deleted. Changes of your own action do not count.
- **`exists`, `count` and `sum` do not count as reading,** and neither does what a before hook read. If you decide by one of these, read the ticket again first: `await ctx.data.ticket.get(id, { lock: true })`.
- **500 records at most** can go in one action, with those that only lose a link.

## 9. What nobody tells you before it runs

- **A sentence for whoever asked.** Only `refuse("An invoice needs a line.")` gives one, and saves nothing; import it from the SDK, like `defineAction`. If your code throws another error, the person hears only a number. If it returns something like `{ ok: false }`, they even hear that all went well, and what the action wrote is saved. Only the report names `ok`.
- **A wrong name in `input`.** `input.emial` is simply `undefined`. A check such as `if (input.emial === …)` then never refuses anything. `npx tsc` finds it.
- **A wrong name in a function for `risk`.** `risk` can be a function, `({ input }) => …`. With a mistake in it, the answer can be `low` each time. `npx tsc` finds this too.
- **Two values that the types do not know.** They can come while an old and a new release run side by side, so do not count on the type alone there:
  - A field that became `required` can still be `null` in a record from before.
  - A `state` can be one that only the newer release has.

**An action has 5 seconds.** If it takes longer, nothing is saved, and the person gets `action.too_slow`.

**An error of `ctx` ends the action also when you catch it.** To see whether a record is there, ask with `exists` or `findOne`: they give an answer and no error if there is none.

## Where to read on

If your action works with prices, [Calculate with amounts](./calculate-with-amounts.md) shows how it adds them up and rounds one.

[RFC 23](../rfcs/0023-running-an-action.md) has the order in which everything happens, and [RFC 14](../rfcs/0014-action-definitions-and-the-catalog.md) all that an action can say about itself.
