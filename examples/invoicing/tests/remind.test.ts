// The reminder for an invoice that nobody has paid, thirty days after it was sent.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fake } from "@unpublished/testing";
import { mailing } from "../services/mailing.ts";
import { harborIn, openInvoicing } from "./invoicing-app.ts";

const sent: { readonly to: string; readonly text: string }[] = [];
let isDown = false;
const app = await openInvoicing({
  fakes: [
    fake(mailing, {
      async send({ to, text }) {
        if (isDown) {
          throw new Error("Nobody answers.");
        }
        sent.push({ to, text });
      },
    }),
  ],
});
const letter = { to: "port@example.com", text: "The invoice for Harbor is still open: 120.0000 EUR." };

test("only an open invoice gets one, not a moment too early, and only once", async () => {
  const company = await app.workspace();
  const { accountant, draft } = await harborIn(company);
  const [open, paid] = [await draft(), await draft("50.00")];
  for (const invoice of [open, paid]) {
    assert.equal((await accountant.post(`/invoices/${invoice}/send`)).status, 204);
  }
  const { version } = await accountant.get("invoice", paid);
  await company.system.run("invoice.pay", { id: paid, version });
  assert.deepEqual([await app.settle(), sent], [[], []]);
  app.clock.set("2026-02-04T08:59:59.999Z");
  assert.deepEqual([await app.settle(), sent], [[], []]);
  app.clock.set("2026-02-04T09:00:00.000Z");
  assert.deepEqual(await app.settle(), []);
  assert.deepEqual([sent.splice(0), app.clock.now], [[letter], "2026-02-04T09:00:00.000Z"]);
  assert.deepEqual([await app.settle({ after: "300 days" }), sent], [[], []]);
});

test("while the other side is down it waits, and then the letter goes", async () => {
  const company = await app.workspace();
  const { accountant, draft } = await harborIn(company);
  await accountant.post(`/invoices/${await draft()}/send`);
  isDown = true;
  const [waiting, ...others] = await app.settle({ after: "30 days" });
  assert.deepEqual(others, []);
  const { id, error, ...told } = waiting ?? assert.fail("The letter went.");
  assert.deepEqual(told, {
    job: "invoice.remind",
    workspace: company.id,
    state: "waiting",
    tries: 1,
    code: "job.failed",
  });
  assert.ok(id && error instanceof Error && error.message === "Nobody answers.");
  isDown = false;
  assert.deepEqual([await app.settle(), sent], [[], []]);
  assert.deepEqual([await app.settle({ after: "5 seconds" }), sent.splice(0)], [[], [letter]]);
});
