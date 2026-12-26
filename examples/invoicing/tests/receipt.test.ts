// The receipt that a customer gets once an invoice is paid.
import assert from "node:assert/strict";
import { test } from "node:test";
import { invoiceLetters } from "../services/letters.ts";
import { codeOf, harborIn, mailbox, openInvoicing, tellPaid } from "./invoicing-app.ts";

const { fake, box, opened } = mailbox();
const app = await openInvoicing({ fakes: [fake] });
const letter = { to: "port@example.com", text: "Thank you for paying the invoice for Harbor: 120.0000 EUR." };

test("a paid invoice has one receipt, also if we hear of the payment twice, and a refused payment has none", async () => {
  const company = await app.workspace();
  const { draft, sent } = await harborIn(company);
  const invoice = await sent();
  assert.deepEqual([await app.settle(), opened()], [[], []]);
  assert.equal((await tellPaid(company, "evt_1", invoice)).status, 204);
  assert.equal((await tellPaid(company, "evt_1", invoice)).status, 204);
  // Nobody can pay what was never sent.
  assert.deepEqual(await codeOf(await tellPaid(company, "evt_2", await draft())), [409, "state.not_allowed"]);
  assert.deepEqual([await app.settle(), opened()], [[], [letter]]);
});

test("each company thanks its own customer, also if two payments have the same number", async () => {
  const [acme, birch] = [await app.workspace(), await app.workspace()];
  for (const [company, email] of [
    [acme, "port@example.com"],
    [birch, "bridge@example.com"],
  ] as const) {
    const { sent } = await harborIn(company, email);
    assert.equal((await tellPaid(company, "evt_1", await sent())).status, 204);
  }
  assert.deepEqual(await app.settle(), []);
  assert.deepEqual(
    opened().toSorted((one, other) => one.to.localeCompare(other.to)),
    [{ ...letter, to: "bridge@example.com" }, letter],
  );
});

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

test("a letter that was taken goes once, also if we did not hear that it was", async () => {
  const company = await app.workspace();
  const { sent } = await harborIn(company);
  await tellPaid(company, "evt_1", await sent());
  box.losesAnswer = true;
  assert.equal((await app.settle()).length, 1);
  box.losesAnswer = false;
  assert.deepEqual([await app.settle({ after: "5 seconds" }), opened()], [[], [letter]]);
});

test("no letter goes out if its role may not read the project or the customer", async () => {
  const hidden = { unavailable: true };
  for (const project of [hidden, { name: "Harbor", customer: hidden }]) {
    const input = {
      data: { invoice: { get: async () => ({ project, total: { amount: "1", currency: "EUR" } }) } },
      use: () => assert.fail("a letter went out"),
    };
    const { send } = invoiceLetters.create(input as unknown as Parameters<typeof invoiceLetters.create>[0]);
    await assert.rejects(send({ key: "1", invoice: "1", opening: "Dear" }), /may not read the project or its customer/);
  }
});
