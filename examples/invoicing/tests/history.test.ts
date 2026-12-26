// Who did what to an invoice.
import assert from "node:assert/strict";
import { test } from "node:test";
import { codeOf, harborIn, mailbox, openInvoicing, tellPaid } from "./invoicing-app.ts";

const app = await openInvoicing({ fakes: [mailbox().fake] });

test("the history says who made, changed and sent an invoice, and what was done by nobody of the company", async () => {
  const company = await app.workspace();
  const { accountant, project, draft } = await harborIn(company);
  const invoice = await draft();
  await accountant.run("invoice.update", { id: invoice, version: 1, due: "2026-03-01" });
  // Somebody else, who has not given a name.
  const ben = await company.member({ roles: ["accountant"] });
  await ben.post(`/invoices/${invoice}/send`);
  assert.deepEqual(await app.settle({ after: "90 days" }), []);
  await tellPaid(company, "evt_1", invoice);
  const answer = await accountant.get(`/invoices/${invoice}/history`);
  assert.equal(answer.status, 200);
  const [at, later] = ["2026-01-05T09:00:00.000Z", "2026-04-05T09:00:00.000Z"];
  const by = { kind: "member", member: accountant.member, name: "Ana" };
  const status = (old: string | null, now: string) => ({ field: "status", old, new: now });
  assert.deepEqual(await answer.json(), [
    { at: later, action: "invoice.pay", by: { kind: "system" }, fields: [status("open", "paid")] },
    {
      at: later,
      action: "invoice.markReminded",
      by: { kind: "system" },
      fields: [{ field: "remindedAt", old: null, new: later }],
    },
    {
      at,
      action: "invoice.send",
      by: { kind: "member", member: ben.member, name: null },
      fields: [status("draft", "open")],
    },
    { at, action: "invoice.update", by, fields: [{ field: "due", old: "2026-02-01", new: "2026-03-01" }] },
    {
      at,
      action: "invoice.create",
      by,
      fields: [
        { field: "project", old: null, new: project },
        { field: "total", old: null, new: { amount: "120.0000", currency: "EUR" } },
        { field: "due", old: null, new: "2026-02-01" },
        status(null, "draft"),
      ],
    },
  ]);
});

test("whoever may see no invoices sees no history of one, and another company does not learn that it exists", async () => {
  const company = await app.workspace();
  const { draft } = await harborIn(company);
  const path = `/invoices/${await draft()}/history` as const;
  const worker = await company.member({ roles: ["worker"] });
  const stranger = await (await app.workspace()).member({ roles: ["accountant"] });
  assert.deepEqual(await codeOf(await worker.get(path)), [403, "access.denied"]);
  assert.deepEqual(await codeOf(await stranger.get(path)), [404, "data.not_found"]);
  assert.deepEqual(await codeOf(await company.stranger.get(path)), [401, "auth.required"]);
});
