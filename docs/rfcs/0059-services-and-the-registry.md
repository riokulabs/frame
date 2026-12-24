# RFC 59: Services, and one registry for everything

Status: accepted

Stories: S-109.6

Decisions used: FND-04, FND-05, FND-09, FND-10, BEH-01

## What a developer writes

**A service.** The price of an invoice, in one place:

```ts
// services/pricing.ts
export const pricing = service("pricing", ({ data }) => ({
  async totalOf(invoice: string) {
    const { customer } = await data.invoice.get(invoice);
    const { plan } = await data.customer.get(customer);
    const sum = await data.line.sum("total", { invoice });
    return plan === "partner" ? sum?.times("0.8") : sum;
  },
}));
```

```ts
const total = await use(pricing).totalOf(params.invoice); // in a route, an action, a hook or another service
```

The same in NestJS, from its documentation and not run:

```ts
@Injectable()
export class PricingService {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  async totalOf(orgId: string, invoiceId: string) {
    /* three queries, each with orgId, and with the transaction passed in if there is one */
  }
}

@Module({ providers: [PricingService], exports: [PricingService] })
export class PricingModule {}

@Module({ imports: [PricingModule], controllers: [InvoicesController] })
export class InvoicesModule {}
```

Here there is no module to wire up. The service works with the rights and the company of whoever calls it. In a route that changes something, it is inside the same transaction, without a word. Whoever saves the result says how to round it, as an action does today ([RFC 34](./0034-exact-amounts-in-code.md)).

**Something that is made once** for the whole process, such as a client for another program:

```ts
export const search = singleton("search", {
  create: () => new SearchClient(process.env.SEARCH_URL),
  close: (client) => client.close(),
});
```

**A service that a plugin offers.** Its package exports the name and the type, and any plugin or the app can provide it:

```ts
// @example/notify-contract
export const notify = capability<Notify>("notify", "1.0.0");
// in the plugin, or in services/ of the app
export const byMail = provide(notify, ({ log }) => ({
  async send(input) {
    /* … */
  },
}));
// whoever uses it
await use(notify).send({ to: "ana@example.com" });
```

**A stand-in in a test,** one line for each. It is called `fake`, because `replace` is for routes ([RFC 58](./0058-routes.md)):

```ts
const app = await testApp({ fakes: [fake(pricing, { totalOf: async () => money("8.02", "EUR") })] });
```

**Where the files are is up to the developer.** By kind, or by topic:

```
routes/send-invoice.ts          features/invoices/routes.ts
services/pricing.ts             features/invoices/pricing.ts
access/roles.ts                 features/invoices/roles.ts
```

## How services work

- **One object for each request.** `service` runs its function once for each request, action or job that uses it. So two requests never share anything through it.
- **`use` gives it at once, and it is made at its first call.** So two services can use each other, and nobody arranges an order. TypeScript then asks both to state what their methods return.
- **Rights.** A service of the app has the rights of the caller and no others. In a route that only reads, it can only read. A provider in a plugin needs the right for the caller and for the role of the plugin, as today.
- **`singleton` gets no caller and no records:** only the log, and settings once an app can have its own. It is made at its first use, once also when two ask at the same time. If that fails, the next use tries again. At the stop it is closed after everything that could use it, the last one made first.
- **Capabilities stay as they are:** a version, and exactly one provider, which the configuration chooses if there are several. What changes is how they are written: the thing itself in place of a text and `declare module`.

## The registry

Today the loader, the comparison with the manifest, the search for lost definitions and the step that prepares an app each know actions, hooks, roles and services by name. Something new, such as a route, would change all of them in four packages.

**From now on, everything that code brings is an entry:**

```ts
interface Entry<Definition> {
  readonly kind: string; // "route", "action", "hook", "role", "service" ...
  readonly name: string;
  readonly owner: string; // "app", or the key of a plugin
  readonly file: string;
  readonly definition: Definition;
}
```

**And each kind is one module,** in the package that runs it:

```ts
export const routes = defineKind<RouteDefinition, Router>({
  kind: "route",
  derive: (entry) => [], // more entries: a route with `writes` brings an action
  manifest: (entry) => ({}), // what a plugin has to state, so that a review sees it
  check: (entries, app) => [], // every problem at once: a wrong form, two of one name
  prepare: (entries, app) => router, // what the running app uses
});
```

An app starts in these steps:

1. Read the configuration, the lock file and the schema. That is data, needs no code, and is **not** in the registry.
2. Load the code of the plugins and the app. Each `define` function marks what it returns with its kind.
3. Collect the entries: what a plugin lists under `contributes`, and what the files of the app export. Something that was defined and not exported is a problem, for every kind.
4. Compare the entries of each plugin with its manifest.
5. `derive`, then `check` for all kinds. Any problem stops the start, and all are shown together.
6. `prepare` each kind.

Only steps 5 and 6 call a kind, and steps 2 to 4 know none by name.

```ts
export default definePlugin({ contributes: [closeTicket, onHold, surveyRoute, byMail] });
```

## What we decided

| Question                                        | Answer                                                                                                                                                       |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Classes and injection by the constructor?       | No. A function and `use` need no module, no decorator and no order, and the types come by themselves                                                         |
| Why `use(pricing)` and not `pricing.totalOf()`? | The service has to know the caller. A plain call could only get that from hidden state, and a forgotten one would run without rights                         |
| Two services with one name?                     | The app does not start. The name stands in the log and in tests                                                                                              |
| Which folders are loaded?                       | `routes`, `actions`, `hooks`, `access`, `services` and `features`. Each may hold every kind. A code file elsewhere is only loaded if one of these imports it |
| What if a file there exports something else?    | A problem, as today. Shared code stands outside, such as in `lib/`. So a guard in the wrong place is never silently missing                                  |
| Can a plugin add a kind of its own?             | Not in version 1. It would become a promise to everybody, and we do not know yet which plugins need it                                                       |
| Is the manifest still written by hand?          | A command writes it from the code. It stays a file that is reviewed and that nobody has to run code to read                                                  |
| What becomes of `ctx.use("text.greeting")`?     | It goes away, together with `Capabilities` and `declare module`. Nothing is released yet                                                                     |

## What it costs

- Moving actions, hooks and roles touches `kernel`, `actions`, `access` and `runtime`. Nothing that a user sees changes in that step, and the tests of today prove it.
- A mistake in the registry hits every kind. In return there is one place to test instead of one for each.
- An app can call a singleton for something that no right protects. That holds for every library.

## Order of building

|     | Slice                                                                                                    | Needs |
| --- | -------------------------------------------------------------------------------------------------------- | ----- |
| 1   | The registry, with reading routes as its first kind (slice 2 of [RFC 58](./0058-routes.md))              |       |
| 2   | Actions and hooks move over, then roles. The old lists in `PluginCode` go away, `contributes` takes over | 1     |
| 3   | `service`, `use`, and `fake` in tests                                                                    | 1     |
| 4   | `singleton`                                                                                              | 3     |
| 5   | `capability` and `provide` in place of the texts                                                         | 2, 3  |
| 6   | The folder `features`, and a command that writes the manifest                                            | 2     |

**Tried:** the types of `service`, `singleton`, `fake` and `capability` with TypeScript 7, also two services that use each other. **Not tried:** the registry, and how long a start takes with it.

Rules around many routes (S-109.7) are the next design. They become one more kind.
