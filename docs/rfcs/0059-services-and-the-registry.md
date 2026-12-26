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
    const { project } = await data.invoice.get(invoice);
    const { customer } = await data.project.get(project);
    const { plan } = await data.customer.get(customer);
    const sum = await data.line.sum("total", { invoice });
    return plan === "partner" ? sum?.times("0.8") : sum;
  },
}));
```

```ts
// in a route
handle: ({ params, use }) => use(pricing).totalOf(params.invoice),
// in an action, a job or a hook
const total = await ctx.use(pricing).totalOf(input.invoice);
// in another service
export const offers = service("offers", ({ use }) => ({ priceOf: (invoice: string) => use(pricing).totalOf(invoice) }));
```

The same in NestJS, from its documentation and not run:

```ts
@Injectable()
export class PricingService {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  async totalOf(orgId: string, invoiceId: string) {
    /* four queries, each with orgId, and with the transaction passed in if there is one */
  }
}

@Module({ providers: [PricingService], exports: [PricingService] })
export class PricingModule {}

@Module({ imports: [PricingModule], controllers: [InvoicesController] })
export class InvoicesModule {}
```

Here there is no module to wire up. The service works with the rights and the company of whoever calls it. In a route that changes something, it is inside the same transaction, without a word. If it rounds, it says how in its own definition ([RFC 34](./0034-exact-amounts-in-code.md) rules 14 to 18).

**Something that is made once** for the whole app, such as a client for another program:

```ts
export const search = singleton("search", {
  secrets: { url: "env:SEARCH_URL" },
  create: ({ url }) => new SearchClient(url.reveal()),
  close: (client) => client.close(),
});
// whoever uses it
await use(search).indices.create({ index: "tickets" });
```

If it has to connect first, `create` is `async`, and whoever uses it waits for it:

```ts
export const search = singleton("search", {
  secrets: { url: "env:SEARCH_URL" },
  create: async ({ url }) => SearchClient.connect(url.reveal()),
  close: (client) => client.close(),
});
const client = await use(search);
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

- **An object belongs to one set of rights, one transaction and one set of limits on writing.** It is made for the piece of code that calls `use`, and nobody else gets it. Such a piece is a route, an action, a hook, a job, each new try of one, and also a **provider**. If a route runs an action with `runsAs`, and both use `pricing`, there are two objects: that of the action has the rights of its role, and the route never gets it. Two requests never share one either.
- **A provider is a piece of its own for each caller.** It has the rights of whoever called it, cut down by those of its plugin, and passes exactly these on to all that it uses. So if the route and the provider of plugin A both use `notify` of plugin B, there are two objects, and A reads no mail that it may not read itself. A private service that a provider of A uses is cut down by the rights of A too.
- **`use` is handed in, like `data`,** and never imported: only what a piece of code was given knows its rights. It needs no `this`. In an action, a job and a hook, `ctx.use("text.greeting")` stays beside it until slice 5.
- **A service that rounds says how:** `service("pricing", { rounds }, create)` or `provide(tax, { rounds }, create)`, and gets `round` and `divide` ([RFC 34](./0034-exact-amounts-in-code.md) rules 14 to 18).
- **`workspace` and `linkTo` are handed in too,** those of the piece of code that uses the service ([RFC 35](./0035-workspaces.md) rules 49 to 52).
- **`use` gives it at once, and it is made at the first call of a method.** What the function returns has methods and nothing else. TypeScript refuses other values, and so does the first call. So two services can use each other, and nobody arranges an order. TypeScript then asks both to state what their methods return.
- **Rights.** A service has the rights of the piece of code that uses it, and no others. In a route that only reads, it can only read. A provider in a plugin needs each right twice: for the caller, and for the role of the plugin, as today. One in the app has the rights of its caller. The same holds for a route that a plugin brings. Actions and hooks of a plugin keep the rights that they have today ([RFC 23](./0023-running-an-action.md) rules 2 and 3).
- **`singleton` gets no caller and no records:** only its `secrets`, and the log once code can write to it. Those are references, as in the configuration, so what stands in `.env` is found. One that is missing stops the start with `settings.secret_missing`, and a text that is no reference with `service.invalid`. That problem names the singleton and the secret, and never the text: it may be the secret itself. Each comes as a `Secret`, which shows its text only with `reveal()` ([RFC 10](./0010-settings-and-secrets.md) rule 32). **Only the app can write `secrets`.** The `singleton` of a plugin gets the `settings` of its plugin instead, so which secret it gets still stands in the configuration of the app. With `secrets` in it, the app does not start. Two apps in one process have one each, also in tests, and a `fake` holds for its own app alone. The secrets of something that is faked are not asked for. It is made at its first use, once also when two ask at the same time.
- **`use(search)` gives the client itself,** as `create` returned it, and no stand-in as for a service. So the client of any library works, also an instance of a class with objects in it. If `create` is `async`, it gives a promise of the client, the same one for everybody, and TypeScript notices a forgotten `await`. `create` has to return an object or a function, or a promise of one. Anything else is `service.invalid`.
- **If `create` fails, everybody who waits for it hears that, and the next use tries again.** It has failed too if it has not finished after 10 seconds, like the `start` of a plugin (`service.too_slow`). What it gives after that is closed, and nobody gets it.
- **A `create` that fails never stops the app,** also if nobody waits for it any more, or if it fails only after its 10 seconds. The app takes note of each such promise by itself, so RFC 11 rule 51 does not count for it. The log has the failure once. Otherwise a route that ends between `use(search)` and its `await`, such as for a page that is not there, would end the app for everybody while the other program is away.
- **`create` and `close` belong to the app and not to the request that asks first.** So an error that the client throws later is one of the app ([RFC 11](./0011-starting-and-stopping.md)), and the end of that request ends nothing.
- **At the stop, a singleton is closed after everything that could use it,** the last one made first, with 5 seconds for each, like the `stop` of a plugin. That is after the plugins have stopped and before the database is closed, within the 40 seconds of the whole stop. One that throws or takes longer is `service.close_failed`, and the next one is closed all the same. `close` gets the client itself, and never a promise. One that is still being made is closed as soon as it is there, within these 5 seconds. One that nobody has used is not made and not closed. A use after that is `service.closed`, and makes no second one.
- **A `fake` of a singleton is what `use` would give:** `fake(search, { indices: { create: async () => ({}) } })`, and `Promise.resolve({ … })` if `create` is `async`. It needs only what the test uses. The real `create` and `close` never run.
- **A plugin offers only what it `provide`s.** Its own `service` and `singleton` are private: `use` from the app or from another plugin throws `service.not_offered`, also for somebody who imported the thing. So a service gives a plugin no right that its own routes, actions and hooks do not have.
- **Capabilities stay as they are:** a version, and exactly one provider, which is settled from data before any code runs. What changes is how they are written: the thing itself in place of a text and `declare module`.
- **The app as a provider stands in the configuration:** `"providers": { "notify": "app" }`, and the lock file shows it. A `provide` in the app without this line is a problem that names it, and so is the line without a `provide`. So nobody takes over a capability, such as `core.auth`, without a change that a review sees.

### What can go wrong

| Code                   | When                                                                                                                                                                                          | What to do                                                       |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `service.taken`        | At the start: two services or singletons have one name                                                                                                                                        | Give each a name of its own                                      |
| `service.invalid`      | At the start: a wrong name, or a service that no file exports. At the first call: the function returned something else than methods. At `use`: the `create` of a singleton returned no object | Export it, or return what the text says                          |
| `service.not_offered`  | At `use`: something that the app does not have, such as the private service of a plugin, or a copy. In a test: a `fake` for one of these                                                      | Export it from a folder with code, or ask the plugin to offer it |
| `service.circular`     | At the first call: two services call each other while they are being made                                                                                                                     | Call the other one inside a method                               |
| `service.too_slow`     | At `use`: the `create` of a singleton has not finished after 10 seconds                                                                                                                       | Look whether the other program answers                           |
| `service.closed`       | At `use`: the app is stopping, and the singleton is closed already                                                                                                                            | Nothing, or wait for work that a request leaves behind           |
| `service.close_failed` | At the stop: the `close` of a singleton threw, or had not finished after 5 seconds                                                                                                            | Look at the error, or close it faster                            |

The log shows the code, as for each error of the framework ([RFC 11](./0011-starting-and-stopping.md) rule 41).

- **The type of `data` in a service can also write,** because one service is there for routes and for actions. In a route that only reads, writing is refused when it runs.
- **What stands outside of the function of a service is shared** by all requests, as in every file. So nothing that belongs to one caller may be kept there.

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
  fromPlugins: true, // a plugin may bring it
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
4. `derive`: a route with `writes` becomes a route and an action.
5. Compare all entries of each plugin with its manifest, also those that were derived. So an update that adds `writes` to a route shows in the manifest, in the lock file and in the review.
6. `check` for all kinds. Any problem stops the start, and all are shown together.
7. `prepare` each kind.

Steps 2 and 3 know no kind by name. From step 4 on, each kind does its own part through the module above.

**What a plugin may bring:** routes, actions, hooks, services, singletons and providers. Everything else stops the start: roles, restrictions and attributes, and `extend`, `replace`, `remove` and `around`. Those say who may do what in the app, and come from the app alone. The one role of a plugin itself stands in its manifest, as today.

### Routes that a plugin brings

- **Rights count twice,** for the caller and for the role of the plugin, also for the services that the route uses and inside the transaction of a change. With `runsAs` it is the role of the plugin alone, and no other role can stand there. A record that an `id()` names has to be there for the caller all the same. An open or a signed route has no caller, so it needs `runsAs` to read anything.
- **The right to the action of a route is asked of the caller alone,** as in the app ([RFC 58](./0058-routes.md)). Only on an open or a signed route does the role of the plugin need it, because nobody else is there.
- **`roles` cannot stand there,** because a plugin does not know the roles of the app. The app says who may call it: with a rule around the address ([RFC 60](./0060-around.md)), or by giving the right to its action. So a route for members with another method than `GET` or `QUERY` needs `writes`, which can be empty. The price: such a route runs in a transaction and calls no other server ([RFC 58](./0058-routes.md)). A plugin that has to ask one, such as a service for translations, does it in a job.
- **What it changes** is limited by its `writes`, and for the collections of others by `mayWrite`, as for every action of a plugin ([RFC 14](./0014-action-definitions-and-the-catalog.md) rules 55 and 56).
- **The app opens it, never the plugin.** Three kinds of routes are closed until the app names them: those for anybody, those for signed messages, and those that read with `runsAs`, also for members. With `runsAs` a guest would read all that the plugin may read, and nobody would have asked the app. The yes stands in `app.config.json`, with method and address, and says what is allowed there:

  ```json
  {
    "mayOpen": {
      "@example/survey": {
        "GET /surveys/:id": { "from": "anyone" },
        "POST /surveys/hook": { "from": "signed", "runsAs": true },
        "GET /surveys/numbers": { "runsAs": true }
      }
    }
  }
  ```

  **It has to say the same as the route,** no less and no more. `writes` and `who` are not part of it. A route changes only what belongs to its plugin, and for everything else there is `mayWrite`. And `who` tells the code only who is asking, for the answer to this person. The manifest shows both.

  If an update turns `signed` into `anyone`, or gives an open page `runsAs`, the old yes no longer fits and the route is closed. Until there is one that fits, the app starts, and the start and `check` name the route, what is different, and what to write (`route.closed`).

  **A closed route is as if the plugin did not bring it.** With `GET /files/:name` in the app and a closed `GET /files/new`, the app answers for `/files/new` as before. A route of the app at the same address is no conflict, until somebody opens the other one. Where nothing else fits, the answer is `request.unknown_address`, or `request.wrong_method` if another method is there. So an update of a plugin takes no address away.

  An address that this plugin does not have, or one that needs no yes, stops the start.
  A route for members with `writes` needs none, also with `runsAs`: whoever calls it needs the right to its action, and the app gives that.
- **The secret of a signed route is a setting of the plugin:** `signed(stripe, { secret: "setting:webhookSecret" })`, and the manifest says that this setting is a secret. With `env:` or `file:` the app does not start: a plugin could read every secret of the app that way. In the app itself, `setting:` is refused.
- **In the manifest,** each route stands with its name, and with `from`, `who`, `runsAs`, `writes`, `calls`, `emits`, `later` and `action` if it has them. Its action is not named a second time. Services and singletons stand there by their names, which give no right.
- **`replace` and `remove` of the app** work there as at every address of a plugin, also at a closed one. A route that the app has replaced or removed needs no yes, and nobody is told that it is closed. So an update that turns such a page into an open one changes nothing for the app. `extend` stops the start until slice 9 of [RFC 58](./0058-routes.md).
- **The `create` of its singletons** gets `{ settings }`. So no secret of an app can have the name `settings`.

```ts
export default definePlugin({ contributes: [closeTicket, onHold, surveyRoute, byMail] });
```

## What we decided

| Question                                        | Answer                                                                                                                                                               |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Classes and injection by the constructor?       | No. A function and `use` need no module, no decorator and no order, and the types come by themselves                                                                 |
| Why `use(pricing)` and not `pricing.totalOf()`? | The service has to know the caller. A plain call could only get that from hidden state, and a forgotten one would run without rights                                 |
| Two services with one name?                     | The app does not start. The name stands in the log and in tests                                                                                                      |
| Which folders are loaded?                       | `routes`, `actions`, `hooks`, `jobs`, `access`, `services` and `features`. Each may hold every kind. A code file elsewhere is only loaded if one of these imports it |
| What if a file there exports something else?    | A problem, as today. Shared code stands outside, such as in `lib/`. So a guard in the wrong place is never silently missing                                          |
| Can a plugin add a kind of its own?             | Not in version 1. It would become a promise to everybody, and we do not know yet which plugins need it                                                               |
| Is the manifest still written by hand?          | A command writes it from the code. It stays a file that is reviewed and that nobody has to run code to read                                                          |
| What becomes of `ctx.use("text.greeting")`?     | It goes away, together with `Capabilities` and `declare module`. Nothing is released yet                                                                             |

## What it costs

- Moving actions, hooks and roles touches `kernel`, `actions`, `access` and `runtime`. Nothing that a user sees changes in that step, and the tests of today prove it.
- A mistake in the registry hits every kind. In return there is one place to test instead of one for each.
- An app can call a singleton for something that no right protects. That holds for every library.

## Order of building

|     | Slice                                                                                                                           | Needs |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | ----- |
| 1   | The registry, with reading routes as its first kind (slice 2 of [RFC 58](./0058-routes.md))                                     |       |
| 2   | Actions and hooks move over, then roles. The old lists in `PluginCode` go away, `contributes` takes over. The folder `features` | 1     |
| 3   | `service`, `use`, and `fake` in tests                                                                                           | 1     |
| 4   | `singleton`                                                                                                                     | 3     |
| 5   | `capability` and `provide` in place of the texts                                                                                | 2, 3  |
| 6   | A command that writes the manifest                                                                                              | 7     |
| 7   | Routes and services of plugins, each with what the manifest states of it. Until then, a plugin that brings one does not start   | 2, 3  |

**Tried:** the types of `service`, `singleton`, `fake` and `capability` with TypeScript 7, also two services that use each other. **Not tried:** the registry, and how long a start takes with it.

Rules around many routes (S-109.7) are the next design. They become one more kind.

## Changes

- 2026-12-25, singletons: `use` gives what `create` returned, and `create` may be `async`. How long it may take, what the stop does with one that is still being made, its `fake`, and what happens if its `close` fails.
- 2026-12-25, routes that a plugin brings: whose rights count, who opens them, where the secret of a signed one stands, and what the manifest says.
- 2026-12-26, by RFC 35: `workspace` and `linkTo` in a service.
- 2026-12-26, by RFC 34: `rounds` of a service.
