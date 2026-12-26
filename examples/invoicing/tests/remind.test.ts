// The letter that asks for the money of an invoice, seven days after it was due.
import assert from "node:assert/strict";
import { test } from "node:test";
import { codeOf, harborIn, mailbox, openInvoicing, tellPaid } from "./invoicing-app.ts";

/** An app of its own, because the clock is that of the whole app. */
async function openedApp() {
  const { fake, box, opened } = mailbox();
  const app = await openInvoicing({ fakes: [fake] });
  /** What was sent once it is this time. */
  const at = async (time: string) => {
    app.clock.set(time);
    assert.deepEqual(await app.settle(), []);
    return opened()
      .map(({ to, text }) => `${to}: ${text}`)
      .toSorted();
  };
  return { app, box, at };
}
const letter = (amount: string, to = "port@example.com") => `${to}: Please pay the invoice for Harbor: ${amount} EUR.`;

test("each invoice that is open seven days after it was due has one letter, in its own company, also if it is late by more", async () => {
  const { app, at } = await openedApp();
  const [acme, birch] = [await app.workspace(), await app.workspace()];
  const [harbor, bridge] = [await harborIn(acme), await harborIn(birch, "bridge@example.com")];
  const paid = await harbor.sent("10.00", "2026-01-01");
  await harbor.sent("20.00", "2026-01-01");
  await harbor.draft("30.00", "EUR", "2026-01-01");
  await harbor.sent("40.00", "2026-01-02");
  await bridge.sent("50.00", "2026-01-01");
  await tellPaid(acme, "evt_1", paid);
  await at("2026-01-05T10:00:00Z"); // The receipt.

  assert.deepEqual(await at("2026-01-07T08:00:00Z"), []);
  assert.deepEqual(await at("2026-01-08T07:59:59Z"), []);
  assert.deepEqual(await at("2026-01-08T08:00:00Z"), [letter("50.0000", "bridge@example.com"), letter("20.0000")]);
  assert.deepEqual(await at("2026-01-08T23:00:00Z"), []);
  await harbor.sent("60.00", "2025-12-01");
  // No server ran for three mornings.
  assert.deepEqual(await at("2026-01-12T12:00:00Z"), [letter("40.0000"), letter("60.0000")]);
  assert.deepEqual(await at("2026-02-12T08:00:00Z"), []);
});

test("101 late invoices on one morning have a letter each", async () => {
  const { app, at } = await openedApp();
  const { sent } = await harborIn(await app.workspace());
  for (let count = 0; count < 101; count += 1) {
    await sent(`${count + 1}.00`, "2025-12-01");
  }
  const letters = await at("2026-01-06T08:00:00Z");
  assert.deepEqual([letters.length, new Set(letters).size], [101, 101]);
});

test("whoever pays while nobody takes our mail is not reminded any more", async () => {
  const { app, box, at } = await openedApp();
  const company = await app.workspace();
  const { sent } = await harborIn(company);
  const invoice = await sent("20.00", "2025-12-01");
  box.isDown = true;
  const waiting = await app.settle({ after: "1 day" });
  assert.deepEqual(
    waiting.map(({ job, state }) => [job, state]),
    [["invoice.sendReminder", "waiting"]],
  );
  await tellPaid(company, "evt_1", invoice);
  box.isDown = false;
  const thanks = "port@example.com: Thank you for paying the invoice for Harbor: 20.0000 EUR.";
  assert.deepEqual(await at("2026-01-06T12:00:00Z"), [thanks]);
});

test("nobody can say by hand that there was a reminder", async () => {
  const { app } = await openedApp();
  const { accountant, project, draft } = await harborIn(await app.workspace());
  const remindedAt = "2026-01-05T09:00:00Z";
  const change = { headers: { "if-match": '"1"' }, body: { remindedAt } };
  const changed = await accountant.patch(`/api/v1/invoices/${await draft()}`, change);
  assert.deepEqual(await codeOf(changed), [403, "access.field_denied"]);
  const body = { project, total: { amount: "1.00", currency: "EUR" }, due: "2026-02-01", remindedAt };
  assert.deepEqual(await codeOf(await accountant.post("/api/v1/invoices", { body })), [403, "access.field_denied"]);
});
