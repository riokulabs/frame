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
- **It can only read.** `writes` is not possible with `from: "anyone"`. Take a signed message or a sign-in for that.
- **`check` and `dev` name every open route,** so that none is open by accident.

An open page can greet whoever is signed in, with [`who: "optional"`](../core/routes.md#who-may-call-it).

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

## Related

- [Routes](../core/routes.md) · [Limits](./limits.md) · [Tokens](../core/routes.md#who-may-call-it): for a program that has an account
