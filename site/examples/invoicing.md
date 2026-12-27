# Invoicing, file by file

A small product that you could sell: companies write down the time that they worked on a project, make an invoice of it, send it, are paid through Stripe, and remind whoever is late. It has about 500 lines, without its tests.

This page goes through it in the order in which you would build it. All of it is in [`examples/invoicing`](https://github.com/riokulabs/frame/tree/main/examples/invoicing), and its README says how to start it.

On this page: [the data](#the-data) · [who may do what](#who-may-do-what) · [a summary](#a-summary-of-a-project) · [a page that updates itself](#a-page-that-updates-itself) · [an invoice for the work](#an-invoice-for-the-work) · [sending it](#sending-it) · [being paid](#being-paid) · [the receipt](#the-receipt) · [reminders](#reminders) · [later](#an-invoice-in-a-week) · [who did what](#who-did-what) · [a file](#a-file-for-the-accountant) · [the page for paying](#where-to-pay) · [tests](#the-tests)

## The data

Four files in `schema/`, one for each kind of record:

| File            | A record is                                         | Belongs to |
| --------------- | --------------------------------------------------- | ---------- |
| `customer.json` | A customer, with a name and an address for mail     |            |
| `project.json`  | A piece of work for a customer                      | A customer |
| `time.json`     | So many minutes on one day, with a note             | A project  |
| `invoice.json`  | An amount, the day on which it is due, and a status | A project  |

From these four files come the tables, the types in the editor, the checks of every input, and addresses such as `POST /api/v1/customers`. A company sees only its own records, and no file says so: it is always so.

The most interesting field is the status of an invoice. It is a [state](../data/states.md), so it goes only the way that stands there:

```json title="schema/invoice.json"
      "states": [
        {
          "id": "st_draft",
          "name": "draft",
          "category": "new"
        },
        {
          "id": "st_open",
          "name": "open",
          "category": "waiting"
        },
        {
          "id": "st_paid",
          "name": "paid",
          "category": "done",
          "effects": ["locked"]
        }
      ],
      "transitions": [
        {
          "action": "send",
          "from": ["draft"],
          "to": "open"
        },
        {
          "action": "pay",
          "event": "paid",
          "from": ["open"],
          "to": "paid"
        }
      ]
```

A draft is sent, an open invoice is paid, and nothing leads back. `locked` means that nobody can change or delete a paid invoice. `event` gives the step a name, which the receipt will need.

## Who may do what

```ts title="access/roles.ts"
/** Works on projects, and writes down for how long. Sees no times of a colleague, and no invoices. */
export const worker = defineRole("worker", {
  grants: [
    allow("customer.read", { fields: ["name"] }),
    allow("project.read"),
    allow("time.create"),
    allow(["time.read", "time.update", "time.delete"], {
      where: ({ record, principal }) => record.createdBy.eq(principal.member),
    }),
  ],
});
```

A worker sees the projects, writes down times, and sees and changes only their own. An accountant sees everything, with one limit that stands in their role:

```ts title="access/roles.ts"
    // The customer has the others already, so their amount stays.
    allow("invoice.update", { where: ({ record }) => record.status.eq("draft"), fields: except("remindedAt") }),
```

Three more roles belong to no person: `billing`, `payments` and `mailer`. A route or a job takes one of them with `runsAs`. All five are in [`access/roles.ts`](https://github.com/riokulabs/frame/blob/main/examples/invoicing/access/roles.ts).

## A summary of a project

The first route only reads. It shows how much work there is and what is still to be paid:

```ts title="routes/project-summary.ts"
import { id, route } from "@unpublished/sdk";

/** What the page of a project shows. */
export const summary = route("GET /projects/:project/summary", {
  roles: ["accountant"],
  params: { project: id("project") },
  async handle({ params, data }) {
    const project = await data.project.get(params.project);
    const open = { project: project.id, status: "open" } as const;
    return {
      name: project.name,
      minutes: await data.time.sum("minutes", { project: project.id }),
      unpaid: await data.invoice.count(open),
      // One amount for each currency.
      total: await data.invoice.sum("total", open),
    };
  },
});
```

- **A project of another company is 404.** `id("project")` and `get` see to that.
- **The database adds up.** `sum` gives an exact amount, one for each currency, also for a thousand invoices.

## A page that updates itself

The page of a project shows its invoices. If a colleague sends one, it stands there a second later. This route says that something has changed:

```ts title="routes/project-page.ts"
/** Says which invoice of the project has changed, and never what stands in it. The page reads that itself, with its own rights. */
export const live = route("GET /projects/:project/invoices/live", {
  roles: ["accountant"],
  params: { project: id("project") },
  async handle({ params, data }) {
    const project = await data.project.get(params.project); // Another company's project is 404, and no silent stream.
    return data.invoice.changes({ where: { project: project.id } });
  },
});
```

The page listens, and reads again what a message names:

```js title="pages/project.js"
  updates = new EventSource(`/projects/${project}/invoices/live`);
  updates.addEventListener("ready", () => next(readAll));
  updates.addEventListener("change", ({ data }) => next(() => readOne(JSON.parse(data).id)));
  updates.addEventListener("gone", ({ data }) => next(async () => invoices.delete(JSON.parse(data).id)));
```

- **A message has only an ID.** The page reads the invoice with its own rights, so nobody sees more than before.
- **No Redis and no second program,** also with several servers. See [live updates](../core/routes.md#live-updates).

## An invoice for the work

What an hour costs should stand in one place. That is a [service](../core/services.md):

```ts title="services/pricing.ts"
import { Money, service } from "@unpublished/sdk";

const perHour = { amount: "90", currency: "EUR" };
/** Half a cent goes up. */
const rounds = { total: { digits: 2, rule: "half away from zero" } } as const;

/** What our work costs. Routes use it, and nobody writes a price anywhere else. */
export const pricing = service("pricing", { rounds }, ({ data, divide }) => ({
  /** For all times of a project that the caller may see. */
  async totalFor(project: string) {
    const minutes = await data.time.sum("minutes", { project });
    return divide(Money.from(perHour).times(minutes), 60, "total");
  },
}));
```

90 minutes at 90 euros are 135 euros. `divide` can lose a part of a cent, so it wants to know how to round: `rounds` says that. See [amounts of money](../data/money.md#round-and-divide).

The route uses it, and writes the draft:

```ts title="routes/invoices.ts"
/** Writes a draft for all the work on a project. Called twice, it bills the same work twice: a time does not know its invoice. */
export const bill = route("POST /projects/:project/invoices", {
  params: { project: id("project") },
  body: { due: date({ required: true }) },
  action: "invoice.bill",
  writes: ["invoice"],
  async handle({ params: { project }, body: { due }, data, use }) {
    const total = await use(pricing).totalFor(project);
    const { id } = await data.invoice.create({ project, total, due });
    return reply({ id, total }, { status: 201 });
  },
});
```

`writes` says what it changes, and `action` is the name of that. An accountant may do it because their role has `allow("invoice.bill")`. Both the invoice and its entry in the history are saved together.

## Sending it

```ts title="routes/invoices.ts"
/**
 * From a draft to an open invoice, once. No role of a person may take this step itself: `billing` does it here, for whoever
 * may do `invoice.deliver`.
 */
export const send = route("POST /invoices/:invoice/send", {
  params: { invoice: id("invoice") },
  action: "invoice.deliver",
  writes: ["invoice"],
  calls: ["invoice.send"],
  runsAs: "billing",
  async handle({ params, data }) {
    await data.invoice.send(params.invoice);
  },
});
```

This is the way to keep people from going past your code. Nobody has the right to `invoice.send`, the step from `draft` to `open`. Only the role `billing` has it, and only this route takes that role. So whatever you add here later, such as a mail, no invoice is ever sent without it.

Two people who press the button at the same moment? One gets 204, the other 409 `state.not_allowed`.

## Being paid

Stripe calls this address after a payment:

```ts title="routes/paid.ts"
/** Stripe has no account here, so its signature says that the message is real. */
export const paid = route("POST /webhooks/stripe", {
  from: signed(stripe, { secret: "env:STRIPE_SECRET" }),
  body: unchecked<PaymentEvent>(),
  ignore: ({ body }) => body.type !== "invoice.paid",
  once: ({ body }) => body.id, // They send a message again if they hear nothing.
  runsAs: "payments",
  action: "invoice.receivePayment",
  writes: ["invoice"],
  calls: ["invoice.pay"],
  async handle({ body, data }) {
    const { invoice } = body.data.object.metadata;
    // Until this is saved, nobody else changes the invoice. For an ID in the address, the framework does that by itself.
    await data.invoice.get(invoice, { select: ["status"], lock: true });
    await data.invoice.pay(invoice);
  },
});
```

| Line     | What it does                                                                                                             |
| -------- | ------------------------------------------------------------------------------------------------------------------------ |
| `from`   | Only a message with the right signature gets in. The secret stands in a variable                                         |
| `body`   | Its form is the business of Stripe, so it is not checked. `PaymentEvent` tells only the editor                           |
| `ignore` | Stripe sends other messages too. They get a friendly answer, and nothing happens                                         |
| `once`   | Stripe sends a message again if it hears nothing. The second one with this ID changes nothing                            |
| `runsAs` | Nobody is signed in here, so the code needs a role                                                                       |
| `lock`   | The ID stands in the message and not in the address, so the code [locks](../data/saving.md#two-people-at-once) it itself |

## The receipt

After the payment, the customer gets a letter. The mail can be down for an hour, so that is a [job](../core/jobs.md):

```ts title="jobs/receipt.ts"
/**
 * After an error it is tried again, and `job.id` is the same each time, so nobody gets two. No person pays here, Stripe does. So
 * the job has a role of its own.
 */
export const sendReceipt = job("invoice.sendReceipt", {
  input: { invoice: id("invoice", { required: true }) },
  runsAs: "mailer",
  run: ({ input: { invoice }, use, job }) =>
    use(invoiceLetters).send({ key: job.id, invoice, opening: "Thank you for paying" }),
});

/** Saved with the payment, or not at all. The event has its name in `schema/invoice.json`. */
export const receipt = on("invoice.paid", ({ event, later }) => later(sendReceipt, { invoice: event.record }));
```

`invoice.paid` is the event of the step in `schema/invoice.json`. The payment and the job are saved together: there is no payment without a receipt, and no receipt without a payment. If the mail fails, it is tried again, up to ten times.

What the letter says stands in a service, because the reminder needs it too:

```ts title="services/letters.ts"
/** A letter to the customer of an invoice. It reads with the rights of the job that sends it. */
export const invoiceLetters = service("invoiceLetters", ({ data, use }) => ({
  async send({ key, invoice, opening }: { readonly key: string; readonly invoice: string; readonly opening: string }) {
    const include = { project: { include: { customer: true } } } as const;
    const { project, total } = await data.invoice.get(invoice, { include });
    if ("unavailable" in project || "unavailable" in project.customer) {
      throw new Error("The role that sends this letter may not read the project or its customer.");
    }
    const text = `${opening} the invoice for ${project.name}: ${Money.from(total).format("en")}.`;
    await use(mailing).send({ key, to: project.customer.email, text });
  },
}));
```

`include` brings the project and its customer along, in one call. A part that the role may not read is `{ unavailable: true }`, and TypeScript makes you think of that.

The last file knows the other company:

```ts title="services/mailing.ts"
/** The company that sends our mail. */
export const mailing = service("mailing", () => ({
  async send({ key, ...letter }: Letter): Promise<void> {
    const answer = await fetch("https://mail.example.com/letters", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": key },
      body: JSON.stringify(letter),
    });
    if (!answer.ok) {
      throw new Error(`The letter was not taken: ${answer.status}`);
    }
  },
}));
```

`key` is the ID of the job, which is the same in each try. So if the answer gets lost on the way, they do not send the letter twice.

## Reminders

Each morning at 8, whoever is a week late gets one letter, and never a second one. It takes three steps:

```ts title="jobs/remind.ts"
/** Each morning, in each company, once with any number of servers. It only looks, so it can start up to 10,000 jobs. */
export const remindOfLate = every("day at 08:00", "invoice.remindOfLate", {
  runsAs: "mailer",
  async run({ data, later }) {
    const isLate = { status: "open", due: lte(today("-7 days")), remindedAt: empty() };
    for await (const { id } of data.invoice.each({ where: isLate })) {
      later(markReminded, { invoice: id });
    }
  },
});
```

It only looks, and starts a job for each invoice. That job remembers the reminder:

```ts title="jobs/remind.ts"
/**
 * The invoice remembers its reminder, and that is saved together with the job of the letter. So each has one, whatever crashes.
 * A job that writes calls no other server, so the letter is a job of its own.
 */
export const markReminded = job("invoice.markReminded", {
  input,
  runsAs: "mailer",
  writes: ["invoice.remindedAt"],
  async run({ input: { invoice }, data, later, now }) {
    const { status, remindedAt } = await data.invoice.get(invoice, { select: ["status", "remindedAt"], lock: true });
    if (status === "open" && !remindedAt) {
      await data.invoice.update(invoice, { remindedAt: now });
      later(sendReminder, { invoice });
    }
  },
});
```

`remindedAt` and the job for the letter are saved together. So if a server dies in the middle, either both are there or neither. The letter itself is a third job, because a job with `writes` calls no other server:

```ts title="jobs/remind.ts"
/** Asks for the money once more, unless somebody has paid since the morning. */
export const sendReminder = job("invoice.sendReminder", {
  input,
  runsAs: "mailer",
  async run({ input: { invoice }, data, use, job }) {
    const { status } = await data.invoice.get(invoice, { select: ["status"] });
    if (status === "open") {
      await use(invoiceLetters).send({ key: job.id, invoice, opening: "Please pay" });
    }
  },
});
```

It looks at the status again: somebody may have paid since the morning.

**Why not all in one?** If one job sent all the letters and the 30th failed, the next try would begin with the first one again.

## An invoice in a week

```ts title="jobs/bill-later.ts"
/**
 * Writes a draft for all the work that is there by then. The draft and the end of the job are saved together, so nobody is
 * billed twice, also if the server dies in the middle. For that it says what it `writes`, and calls no other server.
 */
export const billLater = job("invoice.billLater", {
  input: { project: id("project", { required: true }), due: date({ required: true }) },
  writes: ["invoice"],
  async run({ input: { project, due }, data, use }) {
    await data.invoice.create({ project, due, total: await use(pricing).totalFor(project) });
  },
});
```

A route starts it with `later(billLater, { project, due }, { after: "7 days" })`. It uses the same price as the route above, because both use the service. Its rights are those of whoever has asked for it, as they are in a week.

## Who did what

```ts title="routes/history.ts"
/**
 * Who did what to an invoice, the newest first, 100 at most. The framework writes it with each change, and names a member by ID.
 * The names come from the members themselves. For somebody whom the caller may not see, there is none.
 */
export const history = route("GET /invoices/:invoice/history", {
  roles: ["accountant"],
  params: { invoice: id("invoice") },
  async handle({ params, data }) {
    const { entries } = await data.invoice.history(params.invoice);
    const ids = entries.flatMap(({ by }) => (by && "member" in by ? [by.member] : []));
    const members = await data["core.member"].find({ where: { id: oneOf([...new Set(ids)]) }, limit: 100 });
    const names = new Map(members.records.map(({ id, name }) => [id, name]));
    return entries.map(({ at, action, by, fields }) => ({
      at,
      action,
      by: by && "member" in by ? { ...by, name: names.get(by.member) ?? null } : by,
      fields,
    }));
  },
});
```

Nobody in this app has written an entry into the [history](../data/history.md). The framework does it with each change. This route only adds the names of the members.

## A file for the accountant

```ts title="routes/exports.ts"
/** For everything below this address: who gets in, and how often. */
export const rule = around("/exports/*", { roles: ["accountant"], limit: "10 per hour" });

/** A file for the program of the accountant. */
export const invoices = route("GET /exports/invoices.csv", {
  async handle({ data }) {
    const lines = ["invoice,due,status,amount,currency"];
    for await (const { id, due, status, total } of data.invoice.each({ sort: ["due"] })) {
      const { amount, currency } = total as { amount: string; currency: string };
      lines.push([id, due, status, amount, currency].join(","));
    }
    return reply(`${lines.join("\n")}\n`, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="invoices.csv"',
      },
    });
  },
});
```

`around` holds for each route below `/exports/`, also for one that somebody adds next year. `each` goes through all invoices, a part at a time, so memory is no problem.

## Where to pay

An open invoice should say where to pay it. The address `GET /api/v1/invoices/:id` is there already, and `extend` adds to its answer:

```ts title="routes/invoices.ts"
/** The address is there for each collection. An open invoice also says where to pay it. */
export const withPaymentPage = extend("GET /api/v1/invoices/:id", {
  after: ({ params, answer, use }) =>
    answer?.["status"] === "open" ? { ...answer, payAt: use(paymentPages).linkFor(params.id) } : undefined,
});
```

The client of the company that takes the money is made once for the whole app, with its key:

```ts title="services/payment-pages.ts"
/** Made once, at the first use. If the variable is missing, the app does not start, and names it. */
export const paymentPages = singleton("paymentPages", {
  secrets: { key: "env:PAYMENT_KEY" },
  create: ({ key }) => new PaymentPages(key.reveal()),
});
```

If the variable is missing, the app does not start, and says which one.

## The tests

They run on a real database. This opens the app, with something in the place of the two companies outside:

```ts title="tests/invoicing-app.ts"
export const openInvoicing = ({ fakes = [] }: TestAppOptions = {}) =>
  testApp(join(import.meta.dirname, ".."), {
    fakes: [fake(paymentPages, { linkFor: (invoice) => `https://pay.example.com/${invoice}` }), ...fakes],
  });
```

And this is what a test looks like. It says what a customer would notice:

```ts title="tests/receipt.test.ts"
test("while nobody takes our mail the receipt waits, and then it goes", async () => {
  const company = await app.workspace();
  const { sent } = await harborIn(company);
  await tellPaid(company, "evt_1", await sent());
  box.isDown = true;
  const [waiting, ...others] = await app.settle();
  assert.deepEqual([waiting?.job, waiting?.state, waiting?.tries, others], ["invoice.sendReceipt", "waiting", 1, []]);
  box.isDown = false;
  assert.deepEqual([await app.settle({ after: "5 seconds" }), opened()], [[], [letter]]);
});
```

There are 22 of them, in seven files: that nothing is billed or paid twice, that nobody sees what is not theirs, and that no letter is lost.

## The same in NestJS

| Here                 | In NestJS                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------ |
| `schema/`            | The tables of the ORM, a DTO for each input, a module, a controller and a service for each |
| `access/roles.ts`    | Guards, and a condition in each query                                                      |
| `routes/invoices.ts` | A controller, a service, a transaction, a table for who did what                           |
| `routes/paid.ts`     | The raw body, a check of the signature, a table of the messages that came                  |
| `jobs/receipt.ts`    | Redis and BullMQ, and an outbox so that no receipt is lost                                 |
| `jobs/remind.ts`     | `@Cron`, a lock so that only one server does it, a processor, the company in the query     |

## What it does not do

- **Work can be billed twice.** An invoice is for all times of a project, also for those that an earlier one had.
- **No page to look at.** It answers with JSON.
- **The mail goes nowhere,** because the company in `mailing.ts` does not exist.

## Related

- [Tent rental](./tent-rental.md): the other example · [Getting started](../getting-started.md): build one of your own
