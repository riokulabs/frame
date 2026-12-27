# Open and signed routes

Without another word, a route is for members who are signed in. `from` opens it: to everybody, or to a program that signs what it sends.

## For everybody

```ts title="routes/shop.ts"
import { route } from "@unpublished/sdk";

export const shop = route("GET /shop", {
  from: "anyone",
  runsAs: "window",
  async handle({ data }) {
    return { openInvoices: await data.invoice.count({ status: "open" }) };
  },
});
```

```ts title="access/window.ts"
import { allow, defineRole } from "@unpublished/sdk";

/** What a stranger may see through an open route. No person has it. */
export const window = defineRole("window", { grants: [allow("invoice.read", { fields: ["status"] })] });
```

- **Nobody is signed in, so there are no rights.** `data` is there only with a role in `runsAs`. Allow it as little as possible: the whole world has it.
- **60 calls a minute for each sender,** or your own [`limit`](./limits.md).
- **`check` and `dev` name every open route,** so that none is open by accident.

An open page can greet whoever is signed in, with [`who: "optional"`](../core/routes.md#who-may-call-it).

## A form for guests

An order, a booking or a contact form saves something for somebody who has no account:

```ts title="routes/order.ts"
import { reply, route, string } from "@unpublished/sdk";

export const order = route("POST /orders", {
  from: "anyone",
  runsAs: "order-form",
  limit: "30 per hour",
  action: "invoice.order",
  writes: ["invoice"],
  body: { name: string({ required: true }), email: string({ required: true }) },
  async handle({ body, data }) {
    const total = { amount: "120.00", currency: "EUR" };
    if (!(await data.invoice.exists({ email: body.email }))) {
      await data.invoice.create({ customer: body.name, email: body.email, total, due: "2026-02-01" });
    }
    return reply({ message: "Thank you. We will write to you." }, { status: 202 });
  },
});
```

```ts title="access/order-form.ts"
import { allow, defineRole } from "@unpublished/sdk";

/** Of all invoices, the form can read one field: the one that it compares. */
export const orderForm = defineRole("order-form", {
  grants: [allow("invoice.order"), allow("invoice.read", { fields: ["email"] })],
});
```

- **It needs `runsAs` and a `limit` of its own.** Without one of them, the app does not start.
- **It can do what `writes`, `calls` and the role allow,** and nothing else, also if somebody calls it who is signed in and may do more. Give the role to no person: it would give them these rights.
- **Let the role read only the fields that the form compares.** Then a mistake in your code cannot show a stranger the names of all customers.
- **Do not say what is there already.** The example gives everybody the same answer. If a value has to be unique, the app helps you: whoever sends one that is taken hears only `action.refused`, and in development the window says why.
- **No page of another website can send to it.** It hears 403 `auth.cross_site`. A program that sends neither `Origin` nor `Sec-Fetch-Site` gets in.
- **A [job](../core/jobs.md) that it starts needs a `runsAs` too,** since nobody is signed in. `check` names one that lacks it. If the form may not read the new record, write `asRole: true` at the `id()` in the `input` of the job. Then only the role of the job has to be able to read it.

**So that a form that is sent twice counts once,** make a key when the page opens, with `crypto.randomUUID()`, and send it in the header `Idempotency-Key`. The second one gets the answer of the first. No other form of a key is taken, because with one that somebody can guess they would get the answer of another person. A second try counts for the `limit` too.

**What nobody can prevent for you:**

- Many senders together get around each limit. If a form is attacked, close its address in the [proxy](../online/proxy.md): the app has no switch for that yet.
- If [`proxies`](../online/proxy.md#who-is-asking) is wrong, all visitors are one sender for the app. Then 30 orders an hour are the limit for everybody together.
- Anybody can type the address of somebody else. So send at most one mail a day to each address, without a text of the visitor.
- An ID is no proof. A route such as `POST /orders/:order/cancel` for everybody lets each person cancel who has seen the ID, and `check` warns about it with `route.changes_named`.

## From another program

Stripe, GitHub and others call you when something has happened. They have no account with you. They sign each message with a secret that only you and they know:

```ts title="routes/paid.ts"
import { id, route, signed, string, stripe } from "@unpublished/sdk";

export const paid = route("POST /webhooks/payments", {
  from: signed(stripe, { secret: "env:PAYMENT_SECRET" }),
  body: { event: string({ required: true }), invoice: id("invoice", { required: true }) },
  once: ({ body }) => body.event,
  runsAs: "payments",
  action: "invoice.receivePayment",
  writes: ["invoice"],
  async handle({ body, data }) {
    await data.invoice.update(body.invoice, { status: "paid" });
  },
});
```

```ts title="access/payments.ts"
import { allow, defineRole } from "@unpublished/sdk";

export const payments = defineRole("payments", {
  grants: [allow("invoice.read"), allow("invoice.receivePayment")],
});
```

- **None of your code runs before the signature is right.** Everybody else hears 401 `auth.required`, and the log says what was wrong.
- **The secret stands in a variable,** and the app does not start without it.
- **Only the body is signed, and not the address.** So take nothing that matters from `params` or `query`.
- **A message counts for 5 minutes,** if its sender signs the time.

The real messages of Stripe have more in them than you need. Then write `body: unchecked<PaymentEvent>()`, as [the invoicing example](https://github.com/riokulabs/frame/blob/main/examples/invoicing/routes/paid.ts) does. Your editor knows the type, and nobody has checked that it is so.

## Once

Such programs send a message again if they hear nothing, sometimes hours later. `once` gives the ID of the message. A second one with this ID changes nothing, and gets the same status. That holds also if both come at the same moment.

It is remembered for 30 days, and for ever if the signature has no time. The ID belongs to the `action`: you can move the route to another address, but with another `action` old messages count again.

A signed route with `writes` has to say `once`. `once: false` means that each message counts.

## What you do not need

```ts
ignore: ({ body }) => body.type !== "invoice.paid",
```

They send more than you have asked for. What `ignore` names gets 204, and nothing else runs.

## Which signature

| Sender                                                               | You write                                                                                                                                  |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Stripe                                                               | `stripe`                                                                                                                                   |
| Everybody with [Standard Webhooks](https://www.standardwebhooks.com) | `standardWebhooks`. The secret begins with `whsec_`                                                                                        |
| GitHub                                                               | `signature({ header: "x-hub-signature-256", prefix: "sha256=", encoding: "hex" })`                                                         |
| Slack                                                                | `signature({ header: "x-slack-signature", prefix: "v0=", encoding: "hex", time: "x-slack-request-timestamp", signs: "v0:{time}:{body}" })` |

`signature` describes any other one that uses HMAC with SHA-256:

| Key        | Default    | What it is                                                                |
| ---------- | ---------- | ------------------------------------------------------------------------- |
| `header`   | needed     | The header with the signature                                             |
| `encoding` | needed     | `"hex"` or `"base64"`                                                     |
| `prefix`   | none       | What stands before the signature in the header                            |
| `time`     | none       | The header with the time, in seconds. Then a message counts for 5 minutes |
| `id`       | none       | The header with the ID of the message. `once` gets it as `id`             |
| `signs`    | `"{body}"` | The text that is signed, with `{body}`, `{time}` and `{id}`               |

## In which order

The signature, `ignore`, the check of `body`, `workspace`, `once`, the [rules](./around.md), and then `handle`. So `ignore` sees a body that nobody has checked.

**With [several companies](../data/companies.md),** say with `workspace` for which one a message is. It gives the ID of the company: `workspace: ({ body }) => body.company`.

## Try it

`signed: true` signs a message as the sender would, with a secret for the test:

```ts title="tests/paid.test.ts"
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { testApp } from "@unpublished/testing";

const app = await testApp(join(import.meta.dirname, ".."));

test("a payment counts once, and only with a signature", async () => {
  const company = await app.workspace();
  const { id } = await company.system.run("invoice.create", {
    customer: "Harbor",
    email: "harbor@example.com",
    total: { amount: "120.00", currency: "EUR" },
    due: "2026-02-01",
  });
  const body = { event: "evt_1", invoice: String(id) };
  const send = (signed?: true) => company.stranger.post("/webhooks/payments", { body, ...(signed && { signed }) });

  assert.equal((await send()).status, 401);
  assert.equal((await send(true)).status, 204);
  assert.equal((await send(true)).status, 204);
  const { status, version } = await company.system.get("invoice", String(id));
  assert.deepEqual([status, version], ["paid", 2]); // The second message has changed nothing.
});
```

## Errors

| Status | `code`            | When                                                                                     |
| ------ | ----------------- | ---------------------------------------------------------------------------------------- |
| 401    | `auth.required`   | The signature is missing, wrong, too old or made with another secret. The log says which |
| 400    | `request.invalid` | `once` gives no text of 1 to 190 characters, or one of your functions throws             |
| 404    | `data.not_found`  | The role in `runsAs` finds no such record                                                |
| 422    | `input.invalid`   | The body has another form                                                                |
| 403    | `auth.cross_site` | A page of another website has sent it to an open route that saves                        |
| 429    | `limit.exceeded`  | This sender has reached the `limit`. Nothing was saved                                   |
| 400    | `request.invalid` | The `Idempotency-Key` for an open route is none of `crypto.randomUUID()`                 |

## Related

- [Routes](../core/routes.md) · [Limits](./limits.md) · [Tokens](../core/routes.md#who-may-call-it): for a program that has an account
