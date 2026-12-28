# RFC 58: Routes, and an app that runs in any server

Status: accepted

Stories: S-108.1 to S-108.4, S-109.1 to S-109.5

Decisions added or changed: FND-01 ([ADR 8](../decisions/adr/0008-the-app-is-a-handler.md)), CON-01 ([ADR 9](../decisions/adr/0009-routes-written-by-hand.md))

## What a developer writes

**A route.** What is unpaid in a project:

```ts
// routes/project-summary.ts
export const summary = route("GET /projects/:project/summary", {
  params: { project: id("project") },
  async handle({ params, data }) {
    const project = await data.project.get(params.project);
    const open = { project: project.id, status: "open" };
    return {
      name: project.name,
      unpaid: await data.invoice.count(open),
      sum: await data.invoice.sum("total", open),
    };
  },
});
```

The same in NestJS, from its documentation. We did not run it, and `MembershipGuard` has to be written too:

```ts
@Controller("orgs/:orgId/projects")
@UseGuards(MembershipGuard)
export class ProjectsController {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  @Get(":id/summary")
  async summary(@Param("orgId", ParseUUIDPipe) orgId: string, @Param("id", ParseUUIDPipe) id: string) {
    const [project] = await this.db
      .select()
      .from(projects)
      .where(and(eq(projects.id, id), eq(projects.orgId, orgId)));
    if (!project) throw new NotFoundException();
    const [open] = await this.db
      .select({ unpaid: count(), sum: sum(invoices.total) })
      .from(invoices)
      .where(and(eq(invoices.projectId, id), eq(invoices.orgId, orgId), eq(invoices.status, "open")));
    return { name: project.name, ...open };
  }
}

@Module({ controllers: [ProjectsController] })
export class ProjectsModule {}
```

There, every query has to name the company. Forget it once, and one customer reads the invoices of another. Here, `data` holds only what the caller may see. Eve of another company gets 404. Ben, who may not read invoices, gets 403 and never 0.

**A change.** All of it is saved or nothing, and the history says who did it:

```ts
export const send = route("POST /invoices/:invoice/send", {
  action: "invoice.send",
  runsAs: "sender",
  writes: ["invoice"],
  calls: ["invoice.issue"],
  emits: ["invoice.sent"],
  params: { invoice: target("invoice") },
  body: { note: string({ max: 500 }) },
  async handle({ params, body, data, emit }) {
    if ((await data.line.count({ invoice: params.invoice })) === 0) refuse("An invoice needs a line.");
    await data.invoice.issue(params.invoice, { note: body.note });
    emit("invoice.sent", params.invoice);
  },
});
```

`issue` is a step of the schema, from `draft` to `open`. A status changes only by its steps, and a step refuses when the invoice is not where it begins. So sending twice, also at the same moment, needs no line here. Only the role `sender` may take this step, and accountants may call this route. So nobody opens an invoice past it, and the history still names Ana. The step runs as the action `invoice.issue` inside this one, with its own right, before hooks and restrictions. So it stands under `calls`, as for `run`: `writes` never covers the state ([RFC 14](./0014-action-definitions-and-the-catalog.md) rules 31 and 33), and whoever reads the catalog finds that this route issues invoices. Without it, the change fails with `action.undeclared`. No step has the name of a method of `data.invoice` ([RFC 13](./0013-schema-files-and-the-model.md) rule 18). `refuse` is imported from the SDK, like `route`.

**A webhook.** The signature, the company, the repeat and the rights are one line each:

```ts
export const paid = route("POST /webhooks/stripe", {
  from: signed(stripe, { secret: "env:STRIPE_SECRET" }),
  body: unchecked<StripeEvent>(),
  ignore: ({ body }) => body.type !== "invoice.paid" || !body.data.object.metadata?.workspace,
  workspace: ({ body }) => body.data.object.metadata?.workspace,
  once: ({ body }) => body.id,
  runsAs: "payments",
  action: "invoice.receivePayment",
  writes: ["invoice", "payment"],
  calls: ["invoice.pay"],
  async handle({ body, data }) {
    const invoice = await data.invoice.get(body.data.object.metadata.invoice, { lock: true });
    const amount = amountOf(body); // yours: Stripe counts in cents
    await data.payment.create({ invoice: invoice.id, amount, reference: body.id });
    if (invoice.status === "open" && invoice.total.equals(amount)) await data.invoice.pay(invoice.id);
  },
});
```

**An open page** that greets whoever is signed in:

```ts
export const home = route("GET /", {
  from: "anyone",
  who: "optional",
  handle: ({ who }) => html`<h1>Hello ${who?.name ?? "there"}</h1>`,
});
```

**A route that exists,** because the schema has `invoice`, or because a plugin brings it:

```ts
export const withPage = extend("GET /api/v1/invoices/:id", {
  after: ({ params, answer }) => ({ ...answer, page: `/invoices/${params.id}/page` }),
});
export const list = replace("GET /api/v1/invoices", { handle: ({ data }) => data.invoice.page({ limit: 10 }) });
export const noDelete = remove("DELETE /api/v1/invoices/:id");
```

**A whole app in one file,** or inside a server that is there already:

```ts
const hello = route("GET /hello/:name", { from: "anyone", handle: ({ params }) => `Hello ${params.name}` });
const app = await createApp({ routes: [hello] });

await app.listen(); // our server
server.use(app.listener); // or Express
server.all("/*", (c) => app.fetch(c.req.raw, { address: getConnInfo(c).remote.address })); // or Hono

// or Next.js, which does not know the address of the sender: name the header that your proxy always sets.
// Without such a proxy, whoever asks can write it, and no limit for a sender holds
export const GET = (request: Request) => app.fetch(request, { address: request.headers.get("x-real-ip") });
```

## How it works

**One `App` object.** `createApp` loads the folder, opens the database and starts the plugins. The app has `fetch(request, { address })`, `listener`, `listen()` and `close()`. It leaves the process alone: only `listen` handles signals. The one exception is a rejected promise in a request that nobody waited for, which would otherwise end the whole program ([RFC 11](./0011-starting-and-stopping.md) rule 54). The command `start` uses the same object. Inside, our server does not build a `Request` and a `Response`: the two cost about 17 µs, as much as a whole small request in Fastify.

**The address of the sender** is needed to count: tries to sign in, and requests to open routes. Our server and `listener` take it from the connection. `fetch` cannot, so TypeScript asks for it. In production, a request without a usable address fails wherever something is counted for each sender, with `system.unexpected`, and the log says `server.sender_unknown` and how to repair it. So nobody shares a limit with the whole world, and nobody gets around one. Routes for members go on. In development, such a request counts as one from this computer.

**The life of a request.** Every way in takes the same steps, and the first that fails answers:

1. Read the method, the address and the headers. Find the route. A fixed word wins over a parameter, whatever the order of files. Two routes for one address stop the start.
2. Authenticate the caller, or check the signature on the raw body.
3. Find the workspace, and check that the caller is a member. On an open page, an unknown workspace answers like a record that is not there.
4. Run the rules around the route (middleware, the next design).
5. Check the right to the route.
6. Read and validate `params`, `query` and `body`. A signed message has its own order for steps 2, 3 and 6, in the table below.
7. Run the handler. With `writes`, in a transaction, as an action.
8. Send the answer.

**What a request may cost the database.** Each message costs the app and the database time, whatever stands in it. A test in CI counts them exactly, on both databases, and one more turns it red. These are the most on PostgreSQL, with the look at the token or the cookie:

| Request                                   | Transactions | Messages, at most |
| ----------------------------------------- | ------------ | ----------------- |
| An open route that reads no records       | 0            | 0                 |
| A route for members that reads no records | 1            | 4                 |
| A list                                    | 1            | 5                 |
| A change of one record                    | 2            | 10                |

These are the numbers with a cookie. With a token, a list or a record through an edge is 2, the first question of a route 4, and a change 6, because the member and their roles come with the first question ([RFC 81](./0081-who-asks-in-the-same-message.md)). For who has asked nothing here lately it is one message more, or three for an edge. The look is one message without a transaction ([RFC 16](./0016-connections-and-transactions.md) rule 93). Each further question of the handler is one more. The change counts a text that changed, whose copy for searching is written too. It goes in the same message as the record and the history ([RFC 24](./0024-saving-records.md) rule 64). With many requests at once, a look can go in a transaction again (RFC 16 rule 96), which takes two more. With a token, a change has one transaction. On MariaDB, a statement with values takes two messages (RFC 16 rule 103). Hooks, a repeat key and conditions of a role that need other records add theirs.

- **One transaction for a reading request,** opened at the first question. Steps 2 to 7 use it. The member and their roles are one statement, asked for once. All its questions see the database at one moment, so the isolation level is `REPEATABLE READ` ([RFC 16](./0016-connections-and-transactions.md) rule 15, changed with this). With `READ COMMITTED`, as today, somebody could get a record that was written after their right had ended.
- **Two for a change.** The first checks the caller, before the body is read, so that nobody holds a connection by sending slowly. The second asks for the roles again, because they may have ended in between, then locks the record and reads it once.
- **No connection waits for something else.** If a handler asks nothing for 20 ms, such as during a call to another server, or after 1 second at the latest, the transaction ends. The next question opens a new one, and the member and roles are asked for again. So a right that ended also ends in a long answer, 1 second later at the most.
- **A question that fails harms no other one.** In a reading request it ends the transaction, and the next question opens a new one. Both databases behave the same then. In a change, a failed question ends the whole change, as before.
- **A statement is built and checked once for each form,** and its text is kept: the last 1,000 forms. **No value is kept.** Every value is filled in for each run: the member, their teams, the time, and what was asked for. The workspace is filled in by the session alone, and the check when the statement is built makes sure that it is there. The form holds everything that changes the text, also which conditions the roles have. In development and in tests, each kept text is built again and compared. A test runs each kind of condition for two members with the same role, and in two workspaces. [RFC 82](./0082-questions-that-are-prepared-once.md) goes one step further: a question is prepared once, and its tree is not built again.
- **Nobody gets a connection** before it is clean. On PostgreSQL that is part of the message that ends the transaction (RFC 16 rule 99). On MariaDB it comes after the answer, which does not wait for it.
- **The limit of an open route costs nothing for each request.** Each server counts in memory, and they compare their counts through the database once a second. So with several servers, a sender can get through 60 on each of them before the first comparison.

**One app serves many companies.** The workspace belongs to the request, not to the app: `/w/harbor/projects/…`, a host name, or the token. All that name one have to agree ([RFC 36](./0036-answering-requests.md) rules 13 to 17). The code of a route is the same in both kinds of app:

- **The address of a route never has the company.** `route("GET /projects/:project")` answers `/projects/7` in an app with one company, and `/w/harbor/projects/7` in one with many.
- **`redirect("/projects/7")` stays in the company:** if the request had `/w/harbor` in front, so has the answer. It goes back to the same caller, so nothing else is needed. An address that begins with `/w/`, one with `//` or a scheme, and a `Location` that the route sets itself stay as they are.
- **`linkTo("/projects/7")` in the object of the handler gives a whole address,** for a page and for a mail. It always leads to the company, however the request has named it: `https://app.example.com/w/harbor/projects/7`, from `core.publicUrl`, also after a webhook or with a token. If the host of the request has named the company, it is `https://harbor.example.com` without `/w/harbor`, because the sign-in counts there alone. That is made from `core.workspaceHost` and the name of the company, and never from the `Host` that came: otherwise a stranger could choose the port in a link that somebody else gets. With one company there is no `/w/`. In development without a `publicUrl` it begins with `http://localhost:<port>`. With many companies, a path that begins with `/w/<name>` already names one and stays as it is, behind `core.publicUrl`. `redirect` does the same.
- **`rounds` in a route, and `round` and `divide` in the object of its handler,** work as in an action ([RFC 34](./0034-exact-amounts-in-code.md) rules 14 to 18).
- **`workspace` in the same object is the ID of the company.** An open route that needs no company has none. Both are there in services, actions, hooks and jobs too ([RFC 35](./0035-workspaces.md) rules 49 to 52).
- **An open route looks for the company only if it needs one:** for records, for `who: "optional"`, or for a rule with `by: "company"`. So `GET /hello` answers without one too. **Its 60 per minute are counted before that, for the sender alone and not for each company** ([RFC 60](./0060-around.md)). Otherwise a stranger would get 60 more with each name, and could have invented names looked up without end.
- **The company of a signed message is the one that `workspace` gives,** an ID that has to be in the list of companies. The address needs to name none, so one webhook serves all of them. If it does, both have to agree. Otherwise, and for an unknown company, it is `data.not_found`.
- **With many companies, a signed route with `runsAs` has to say `workspace`,** or the app does not start. Only the address could name the company then, and nobody has signed that: a message for Harbor could be sent again to `/w/birch/…`, and would count there. **The secret belongs to one sender for the whole app.** No customer may get it: with it, Harbor could sign a message for Birch.

**One registry.** Everything that an app or a plugin brings is an entry: its kind, name, owner, file and definition. Each kind has one module that validates its entries, finds conflicts and prepares them for running. Loading files, comparing plugins with their manifest, `check` and `app.routes` work on entries and know no kind. Routes are the first kind. Actions and hooks move over next, then services and jobs are added without touching the loader.

## What we decided

| Question                                      | Answer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who may call a route?                         | Without `from`, members only. `roles: ["accountant"]` narrows that. With `writes`: nobody, until a role allows the action. A route for members with another method than `GET` or `QUERY`, and without `writes`, has to state `roles`, because it may do something outside. For an open or signed route, `from` says who may. `check` lists every route that all members can call                                                                                                                   |
| What may a token with the scope `read` do?    | Call `GET` and `QUERY`. Every other method gives `auth.missing_scope` before any code runs, also without `writes`: the route may do something outside of the app                                                                                                                                                                                                                                                                                                                                   |
| What may an open or signed route do?          | What the role in `runsAs` may do. Without one, it reads no records. 60 requests a minute for each sender, if it is open                                                                                                                                                                                                                                                                                                                                                                            |
| In which order is a signed message read?      | Signature on the raw bytes, `ignore`, validation, `workspace`, `once`, the rules around the route, then the handler. So `ignore` sees a body that nobody has checked, and its type says so: `unknown`, unless the body is `unchecked`. What it ignores is answered with 204, and nothing else runs. If one of these functions throws, it is `request.invalid`, and the log has the error                                                                                                           |
| Who is signed in, on an open page?            | Ignored, unless a `GET` route says `who: "optional"`. Then `who` has the ID and the name of the member of this company, never the ID of the account. Somebody of another company counts as nobody. It gives no rights: the records still follow `runsAs`. A token, or a sign-in that has ended, counts as nobody. No cache may keep the answer                                                                                                                                                     |
| Validation                                    | Our field types, or any library with Standard Schema, such as Zod. Unknown input is refused. A route can say that other values behind the `?` are ignored, because mail programs add some                                                                                                                                                                                                                                                                                                          |
| What can a handler return?                    | A value (JSON), a text, nothing (204), `reply(value, { status })`, `redirect(path)`, or a `Response`, also a stream. With `writes`, no `Response`. **Everything about the answer is checked before the change is saved,** also its status and its headers, so an answer that cannot be sent saves nothing. A page is written with `html`, which escapes every value. HTML may run no script unless the route sets its own `Content-Security-Policy`                                                |
| A mistake in a question of the code?          | `system.unexpected`, 500, with the number of the request. The log has the code, the fields and the place. A route with `writes` answers `action.failed`. `data.page_mark_invalid`, `data.not_found` and what begins with `access.` stay as they are: they are about what the caller sent or may do                                                                                                                                                                                                 |
| Why does a change have a name?                | Roles and history use it. So an address can move without taking rights away. It runs only at its address, with the rules around it, until the app opens another way, such as the command line                                                                                                                                                                                                                                                                                                      |
| Why `/api/v1/invoices` and not `/invoices`?   | You write the address that you call. One setting can put a prefix before your own routes                                                                                                                                                                                                                                                                                                                                                                                                           |
| Calls to other servers in a changing route    | Not there: it runs in a transaction, for 5 seconds at most, and may run again. A `POST` without `writes` can call out first and then `run` an action. A `GET` can never change anything, also not through a service                                                                                                                                                                                                                                                                                |
| `reply(…, { status: 409 })` after a change?   | Nothing is saved, and the answer goes out as it is. That holds for each status from 400 on. So whoever gets one knows that nothing has changed, may send the request again, and a repeat key is free again. Where that is not certain, the code is `system.outcome_unknown`, as for a rule around the route that says no afterwards ([RFC 60](./0060-around.md)). What has to stay, such as a note that somebody tried, is saved by an action that a route without `writes` runs before it answers |
| `after` on a route that changes something     | Runs in the same transaction. If it fails, or makes the answer one with a status from 400 on, nothing is saved. A repeat with the same key gets the same answer, with what `after` added                                                                                                                                                                                                                                                                                                           |
| A repeat key on a route without `writes`?     | It is ignored, because the framework cannot know what such a route does outside. Many senders of webhooks send one with each message, so it is no mistake. A signed route that must not run twice has `writes` and `once`                                                                                                                                                                                                                                                                          |
| Two files for one address?                    | Several may `extend` it, in the order of their paths. `replace` or `remove` beside anything else for this address is a problem that names both files                                                                                                                                                                                                                                                                                                                                               |
| What does `remove` close?                     | The address for this method: 405, or 404 if no method is left. The action stays, and `check` says in which other ways it can run. To close those, take the right away                                                                                                                                                                                                                                                                                                                              |
| The same webhook twice, also at the same time | One change, and the same status. Remembered for 30 days, for this action and this company. If the signature covers no time, it is never forgotten                                                                                                                                                                                                                                                                                                                                                  |
| How long may an answer take?                  | 30 seconds until it begins, or as the route says. Then as long as it needs                                                                                                                                                                                                                                                                                                                                                                                                                         |
| May a plugin open a route to everybody?       | Only after the app names the address in its configuration ([RFC 59](./0059-services-and-the-registry.md))                                                                                                                                                                                                                                                                                                                                                                                          |

## Changing a route of a plugin

- **`extend`, `replace` and `remove` take an address that a plugin answers,** such as the generated ones of `rest`. For a route of the app itself, the problem at the start says to change the route.
- **The plugin says which addresses it has,** each with its method, in `describe` ([RFC 36](./0036-answering-requests.md)). The app asks for them once when it is prepared. An address that is not among them stops the start, and the problem names the nearest one.
- **`after` gets `answer`, the value of the JSON that this caller would get,** beside `params`, `query`, `data` and `use`. `data` only reads, with the rights of the caller. For an answer without JSON, `answer` is `undefined`.
- **`params` and `query` have the text that was sent,** decoded, because the plugin and not the app says what is valid there. A name that came once in `query` is a text, one that came more often is a list of texts, and one that did not come is missing. The type says so: `string | readonly string[] | undefined`. So `query.limit > 100` does not compile.
- **What `after` returns takes the place of the value.** Status and headers stay as they were, also `ETag`, because it names the version of the record and not the text. With `reply(value, { status, headers })`, what is given there is changed too. If it returns nothing, the answer stays as it was, as for a rule ([RFC 60](./0060-around.md)).
- **`after` runs only for an answer below 400.** A refusal comes out as it was. If `after` refuses or throws, that is the answer.
- **With several, each gets what the one before it left,** in the order of their paths.
- **No rule reaches an address that is only extended:** it still belongs to the plugin, and [RFC 60](./0060-around.md) refuses such a rule at the start. A replaced address belongs to the app, so rules reach it.
- **`extend` is for `GET` and `QUERY` until the slice for changes.** At any other address, the app does not start, and says so. A generated change is answered by the plugin after it was saved, and `after` has to run before that.
- **A replaced address is a route of the app like any other:** its own `from`, `roles`, body and limits, and the rules around it. Nothing of the old one counts any more. It is found before the plugin, and so is a removed one, which answers 405 with the methods that are left, or 404. A fixed word of the plugin comes before a parameter: `/invoices/.query` never goes to a change of `/invoices/:id`.

## Signed messages

- **`signed(scheme, { secret })` takes one of three schemes.** `stripe` is the one of Stripe. `standardWebhooks` is that of [Standard Webhooks](https://www.standardwebhooks.com), which many senders use: HMAC-SHA-256 with a `whsec_` secret. For everybody else, `signature` describes it as data:

  ```ts
  export const slack = signature({
    header: "x-slack-signature",
    prefix: "v0=",
    encoding: "hex",
    time: "x-slack-request-timestamp",
    signs: "v0:{time}:{body}",
  });
  export const github = signature({ header: "x-hub-signature-256", prefix: "sha256=", encoding: "hex" });
  ```

- **What `signature` can say:** the header, what stands before the value, `hex` or `base64`, and the headers of the `time` in seconds and of the `id`, if there are any. `signs` is the text that is signed, and `{body}` if it is absent. It is always HMAC-SHA-256 with the text of the secret as the key. `{body}` stands in `signs` exactly once, and `{time}` and `{id}` exactly if their headers are named. Otherwise the app does not start.
- **A message with a time counts for 5 minutes,** before and after the time of the server, in every scheme. Nobody can change that. So a scheme covers the time if it names one. A sender that tries again signs again.
- **The time has digits only and no zero in front, and an ID only letters, digits, `_` and `-`,** at most 190. Between two of `{id}`, `{time}` and `{body}` in `signs`, there has to be a character that neither of them can have, such as `.` or `:`, or the app does not start. So one signed text can be read in one way only, and nobody can move a part of one into the other and keep the signature.
- **A secret that cannot be a key stops the start:** an empty one, and for `standardWebhooks` one without `whsec_` and 24 to 64 bytes in base64 behind it. The problem names the route and the secret, and never its text.
- **A header of `stripe` or `standardWebhooks` can have several signatures,** because these senders sign with the old and the new secret while one is replaced. Each is compared, always in constant time, and one that is right is enough. A header of `signature` has one value.
- **Missing, wrong, too old and signed with another secret get the same answer,** 401 with `auth.required`. The log says which it was, without the secret and without the body.
- **A signed route with `writes` has to say `once`,** or `once: false` if each message counts by itself. Without either, the app does not start.
- **With `writes`, the role in `runsAs` needs the right to the action,** as `allow("invoice.receivePayment")`, on a signed route and on an open one. Nobody else is there who could have it. Without it, the app does not start. So the restrictions and conditions on this action hold as for everybody. On a route for members, the caller needs that right, and the role does not.
- **A message with an ID that came before is a repeat, whatever else stands in it.** Some senders change a part when they send it again, such as the number of tries. So `request.key_reused` does not exist here.
- **The IDs are kept for the company and the name of the action, such as `invoice.receivePayment`.** Neither the address nor the role counts. Otherwise every message would count again after the address moved, or after the role got another name. Whoever renames the action begins anew, as with its rights.
- **They stand in the table of the repeat keys,** under a caller of their own that no member and no token can be. So that they stay for 30 days or for ever, each is written as saved so much later, and for ever is the end of the year 9999. So everybody who deletes old keys leaves them alone: a request that takes a key ([RFC 23](./0023-running-an-action.md) rule 39), and the app at night ([RFC 63](./0063-tables-that-can-grow.md)).
- **Of the answer, only the status is kept,** and a repeat gets it without a body. Senders look at nothing else, and an answer with personal data would stay as long as the ID.
- **`once` needs `writes`,** also if a route only puts a job into the queue. The ID is saved with the change, so there is no moment in which a message is remembered and its work is lost, or the other way round. A signed route without `writes` that says `once` does not start. What such a message does outside of the app, such as ordering a parcel, belongs into a job that the route enqueues.
- **`once` gives a text of 1 to 190 characters.** Anything else is `request.invalid`, and nothing is saved. So a message without an ID is never taken for the one before it, and the sender sees that it did not arrive.
- **`workspace` and `once` get the `body` and the `id` of the scheme,** and nothing else: no other header, no `params` and no `query`. What is not signed can be changed by whoever sends an old message again, such as the delivery number of GitHub. The address is not signed either: a message for `/hooks/acme/github` could be sent to `/hooks/birch/github`, and would be saved at Birch.
- **The handler gets `params` and `query` as well,** and has to know that nobody has signed them. The same message for the same action is a repeat, whatever stands there.
- **The rules around a signed route run after `once`.** So they know the company, also for `by: "company"`, and none runs for a wrong signature or for what is ignored. They have no visitor. For a message that came before, they run again, as for every repeat: they see the saved answer, and the handler does not run.
- **A record that the address or the body names in an ID field is looked up with the rights of the caller, also with `runsAs`,** as for an action. A field with `asRole: true` is looked up with the role ([RFC 23](./0023-running-an-action.md) rule 13). An open or a signed route has no caller, so there it is always the role.

## An open route that saves

A guest books a place. Nobody knows them, so the route says as which role it works, what it may change, and how often one sender may ask:

```ts
export const book = route("POST /courses/:course/bookings", {
  from: "anyone",
  runsAs: "booking-form", // access/roles.ts: allow("course.book"), and what the form has to read
  limit: "30 per hour",
  action: "course.book",
  writes: ["booking"],
  params: { course: id("course") },
  body: { name: string({ required: true }), email: string({ required: true }), seats: integer({ required: true }) },
  async handle({ params, body, data, later }) {
    const booking = await data.booking.create({ ...body, course: params.course });
    later(confirmBooking, { booking: booking.id }); // A job with a role of its own.
    return reply({ seats: body.seats }, { status: 201 });
  },
});
```

In NestJS, this is `@Public()` and `@Throttle()`, and from there on the code may do everything.

- **It needs `runsAs`, and it needs a `limit` of its own.** If one of the two is missing, the app does not start: `route.invalid`, which says which one. A limit in a rule around the route does not count for that. The 60 per minute that count by themselves are meant for reading.
- **It can do what `writes`, `calls` and the role allow,** and nothing else. A step of a state in `calls` is possible, if the role has the right to it. Whoever is signed in is nobody here: they get no right of their own, and count for the limit by their address. The role gives its rights to each person who gets it, so nobody should.
- **In this order it is looked at:** the page that sends, the limit, the company, the body, the repeat key, and then the database for the change. So whoever asks too often costs nothing.
- **A page of another website cannot send to it.** A request with `Origin` or `Sec-Fetch-Site` has to pass [RFC 36](./0036-answering-requests.md) rule 19, also without a cookie. `Origin: null` and `same-site` do not pass. Otherwise it is `auth.cross_site`, and does not count for the limit. A request with neither of the two passes, unless it brings the cookie of a sign-in: a program sends none of the three. That is as for signing in ([RFC 45](./0045-signing-in-with-a-password.md) rule 23).
- **A repeat key has to have the form that `crypto.randomUUID()` gives,** version 4. Any other is `request.invalid`. All strangers are one caller for [RFC 23](./0023-running-an-action.md) rule 36, so a key that somebody can work out, such as a hash of the address, would show them the answer of another. The page makes the key in the browser when the form is opened. It counts for one action in one company. The same key with other `params`, another `query` or another body is `request.key_reused`, and nothing is saved.
- **A repeat counts for the limit too.** Otherwise one key would be a way to ask without end.
- **Of the answer, at most 10,000 characters are kept.** The repeat of a longer one gives `request.replay_unavailable`. Otherwise strangers could fill the table.
- **If a value has to be unique and is there already, the answer does not say so.** It is `action.refused`, without a field, in place of `data.conflict`. The window in development has it in full. It is still a no, where another address gets a yes. The code cannot catch it, because a failed question ends the whole change. So it looks first whether the value is there, gives both the same answer, and writes the truth in a mail. For that, the role has to read this collection. If two send the same value at the same moment, one of them gets the `action.refused`.
- **A job runs only with a `runsAs` of its own,** also one that follows an event ([RFC 43](./0043-jobs.md) rules 54 and 75). `check` and the start look for the jobs without one that follow an event which this route can cause: of a collection in its `writes`, of a step in its `calls`, one in its `emits`, and the same of each action that it calls. That is the warning `job.needs_role`, with the job, the route and the file of the `on`. It holds for signed routes too. Only the function of `on` knows which job it starts, so it is called with an invented event ([RFC 43](./0043-jobs.md) rule 72): for `created`, `updated`, `deleted` and `restored` once as if every field had changed, and once as if none had. A job behind another condition is not found. Nothing unsafe follows from that: in the request, `later` refuses it all the same, and nothing is saved.
- **`check` and the start name each open route that may change or delete what a stranger names,** with the warning `route.changes_named`: an `id()` or a `target()` in `params`, `query` or `body` leads to a collection that the route may change. That is one in its `writes`, one whose step stands in its `calls`, and one in the `writes` of an action that it calls. So `POST /bookings/:booking/cancel` with `calls: ["booking.cancel"]` is named. A record that comes in as a `string()`, such as by its number, is not found by this. An ID is no proof, and neither is a number. Both stand in links and in mails, so whoever has one could cancel the booking of somebody else. That needs a secret link, which has no design yet.
- **The history has the role and the action,** and not the address of the sender.
- **A switch can close it,** as every action ([RFC 63](./0063-tables-that-can-grow.md)). There is no limit for all senders together by itself: with one, a single attacker could close the form for everybody.
- **A plugin cannot have such a route yet.** The yes of an app to reading must not cover saving after an update.

**What stays possible, and stands in the guide:** many senders together get around each limit. A letter to an address that a stranger typed can reach somebody who never asked, so at most one for each address and day, and without a text of the visitor. A guest cannot look at their booking later. A form on another website of the company has to send through its own server: `core.allowOrigins` would open the whole app to that website, with cookies. Asking another server whether a visitor is a person has no place here yet.

## What it costs

- A role may read more than the caller. What such a route returns is the responsibility of its author.
- An app can call other servers and write files. No right protects that.
- A sender that signs in another way, such as with a public key, cannot be described yet. Nor can a second secret for the app itself. Stripe and senders with Standard Webhooks sign with both while one is replaced. With other senders, a message that is signed with the other secret in that time is refused, and not every sender tries again by itself.

## Order of building

|     | Slice                                                                                                      |
| --- | ---------------------------------------------------------------------------------------------------------- |
| 1   | `createApp` with `fetch`, `listen` and `close`. Our server and `start` use it                              |
| 2   | The registry, with reading routes as its first kind. Validation, answers, `from: "anyone"`                 |
| 2b  | The costs above: one transaction for a reading request, and statements that are kept. The test that counts |
| 3   | Many workspaces in a running app                                                                           |
| 4   | Actions and hooks move to the registry. `data.invoice` replaces `data("invoice")`                          |
| 5   | `writes`, with two transactions and a record that is read once                                             |
| 6   | `signed`, `workspace`, `once`, `runsAs`, and the limit for open routes                                     |
| 7   | `extend` for reading, `replace`, `remove`                                                                  |
| 8   | `listener`, and tests inside Hono, Express and Next.js                                                     |
| 9   | `extend` for changes, and rules around what a plugin answers by itself. Routes of plugins: RFC 59, slice 7 |

Each slice brings its part of the invoicing example and its test tools. **Not tried yet:** how much time the limits for the database save. The types of `route` were compiled with TypeScript 7.
