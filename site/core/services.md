# Services

A service is code that routes, jobs and actions share. It reads and changes records with the rights of whoever uses it, so it needs no check of its own.

```ts title="services/receivables.ts"
import { service } from "@unpublished/sdk";

export const receivables = service("receivables", ({ data }) => ({
  /** What a customer still has to pay. */
  openFor: (customer: string) => data.invoice.sum("total", { customer, status: "open" }, { currency: "EUR" }),
}));
```

```ts title="routes/open.ts"
import { route } from "@unpublished/sdk";
import { receivables } from "../services/receivables.ts";

export const open = route("GET /customers/:customer/open", {
  handle: ({ params, use }) => use(receivables).openFor(params.customer),
});
```

Export it from a file in `services/`, and get it with `use`. There is no module, no constructor and no list of providers. The examples use the invoices of [Getting started](../getting-started.md).

**A function is often enough.** Code that needs no records and no other service can be a plain function in a file outside of `services/`, such as `lib/dates.ts`. In `services/`, a file may export only what a function of the framework gave, such as `service`.

## What a service may do

It gets the `data` of the code that uses it:

| Used in                        | It sees                              | It can change                |
| ------------------------------ | ------------------------------------ | ---------------------------- |
| A route that only reads        | What the caller may see              | Nothing                      |
| A route or a job with `writes` | What the caller, or the job, may see | What stands in that `writes` |
| An action                      | What whoever runs the action may see | What stands in its `writes`  |
| Any of them with `runsAs`      | What that role may see               | The same                     |

So the same service counts all invoices for an accountant, and fewer for somebody whose role shows them only some. A change is part of the transaction of the route: it is saved with everything else, or not at all.

```ts title="services/settlement.ts"
import { refuse, service } from "@unpublished/sdk";

export const settlement = service("settlement", ({ data }) => ({
  async settle(invoice: string) {
    const { status } = await data.invoice.get(invoice, { lock: true });
    if (status === "paid") {
      refuse("This invoice is paid already.");
    }
    await data.invoice.update(invoice, { status: "paid" });
  },
}));
```

```ts title="routes/settle.ts"
import { id, route } from "@unpublished/sdk";
import { settlement } from "../services/settlement.ts";

export const settle = route("POST /invoices/:invoice/settle", {
  params: { invoice: id("invoice") },
  action: "invoice.settle",
  writes: ["invoice"],
  handle: ({ params, use }) => use(settlement).settle(params.invoice),
});
```

```ts title="access/accountant.ts"
import { allow, defineRole } from "@unpublished/sdk";

export const accountant = defineRole("accountant", {
  grants: [allow("invoice.read"), allow("invoice.create"), allow("invoice.settle")],
});
```

The route says what it changes, not the service. In a route without `writes`, `settle` fails with a 500. Your editor does not warn you about that.

## A service that uses another one

```ts title="services/reminders.ts"
import { service } from "@unpublished/sdk";
import { receivables } from "./receivables.ts";

export const reminders = service("reminders", ({ use }) => ({
  async textFor(customer: string) {
    const { amount, currency } = await use(receivables).openFor(customer);
    return `You still have to pay ${amount} ${currency}.`;
  },
}));
```

Two services can use each other. Call the other one inside a method, as here, and not while the service is made.

## Amounts of money

A service that divides or rounds says how, in `rounds`. Whoever uses it need not know:

```ts title="services/late-fees.ts"
import { Money, service } from "@unpublished/sdk";

const rounds = { fee: { digits: 2, rule: "half away from zero" } } as const;

export const lateFees = service("lateFees", { rounds }, ({ data, divide }) => ({
  /** 5 percent. */
  async feeFor(invoice: string) {
    const { total } = await data.invoice.get(invoice);
    return divide(Money.from(total).times(5), 100, "fee");
  },
}));
```

## How long it lives

The function runs once for each request, job or try of an action, when the first method is called. So a variable in it belongs to one caller, and you can keep there what you have read already. What all requests share, such as a connection, is a [singleton](./clients-and-secrets.md).

A change can be tried up to three times when two of them meet. Each try gets a new service, so do not call another server in one that changes records. Start a [job](./jobs.md) instead.

## Testing

A test calls the route, with the real service. `fake` puts another one in its place:

```ts title="tests/open.test.ts"
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fake, testApp } from "@unpublished/testing";
import { receivables } from "../services/receivables.ts";

const app = await testApp(join(import.meta.dirname, ".."), {
  fakes: [fake(receivables, { openFor: async () => ({ amount: "7", currency: "EUR" }) })],
});

test("the route gives what the service says", async () => {
  const company = await app.workspace();
  const ana = await company.member({ roles: ["accountant"] });
  const answer = await ana.get("/customers/Harbor/open");
  assert.deepEqual(await answer.json(), { amount: "7", currency: "EUR" });
});
```

Give a fake to what leaves your app, such as a service that sends mail. What reads your own records is better tested as it is.

## Signature

```ts
service(name, create);
service(name, { rounds }, create);
```

| Part     | What it is                                                                                    |
| -------- | --------------------------------------------------------------------------------------------- |
| `name`   | Letters, digits and `-`, 64 at most, beginning with a small letter. Each name exists once     |
| `rounds` | How `round` and `divide` round, by a name for each rule                                       |
| `create` | Gets the values below, and returns an object with methods and nothing else. It is not `async` |

| `create` gets     | What it is                                                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data`            | The records, as whoever uses the service has them                                                                                                             |
| `can`             | Whether they have a right: [`await can("invoice.read", "email")`](../people/roles.md#ask-what-they-may-do). It throws where a role reads in place of a person |
| `use`             | Gives another service or a singleton                                                                                                                          |
| `log`             | Writes to the [log](../online/logs.md#your-own-lines)                                                                                                         |
| `measure`         | [Runs a function, and says how long it took](../online/logs.md#measure-a-part-yourself) if the request is slow                                                |
| `round`, `divide` | Exact amounts, by a rule in `rounds`. Only with these                                                                                                         |

## Errors

| `code`                | When                                                        | What to do                                                      |
| --------------------- | ----------------------------------------------------------- | --------------------------------------------------------------- |
| `service.invalid`     | A wrong name, or `create` gives something else than methods | The message names the file                                      |
| `service.taken`       | Two services or singletons have the same name               | Rename one                                                      |
| `service.not_offered` | `use` got a service that no file in `services/` exports     | Export it. Those that a plugin brings are for that plugin alone |
| `service.circular`    | Two services call each other while they are made            | Call the other one inside a method                              |

## Coming from NestJS

| NestJS                                           | Here                                                   |
| ------------------------------------------------ | ------------------------------------------------------ |
| `@Injectable()`, `providers`, `exports`          | `service("name", …)`, exported from a file             |
| `constructor(private invoices: InvoicesService)` | `use(invoices)`                                        |
| `@InjectRepository(Invoice)`                     | `data.invoice`                                         |
| `Scope.REQUEST`                                  | What every service is                                  |
| `Scope.DEFAULT`, one for the whole app           | [`singleton`](./clients-and-secrets.md)                |
| `useFactory`, `ConfigService` for a key          | [`singleton`](./clients-and-secrets.md) with `secrets` |
| `forwardRef()`                                   | Not needed                                             |
| `overrideProvider()` in a test                   | `fake(service, …)`                                     |

## Related

- [Clients and secrets](./clients-and-secrets.md): what is made once for the whole app
- [Actions](./actions.md): a change with a name of its own
- [Routes](./routes.md) and [Jobs](./jobs.md), which use services
