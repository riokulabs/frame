// From the work on a project to an invoice that somebody has paid.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Money } from "@unpublished/sdk";
import { fake, type TestApp } from "@unpublished/testing";
import { pricing } from "../services/pricing.ts";
import { codeOf, harborIn, openInvoicing } from "./invoicing-app.ts";

const app = await openInvoicing();

/** What an invoice for 90 minutes of work is about. */
async function billedIn(one: TestApp) {
  const company = await one.workspace();
  const { accountant, project } = await harborIn(company);
  const ben = await company.member({ roles: ["worker"] });
  await ben.run("time.create", { project, day: "2026-01-05", minutes: 90 });
  const answer = await accountant.post(`/projects/${project}/invoices`, { body: { due: "2026-02-01" } });
  assert.equal(answer.status, 201);
  const { id } = (await answer.json()) as { id: string };
  return (await accountant.get("invoice", id)).total;
}

test("an invoice has the price of the work, and a test can put another price in its place", async () => {
  assert.deepEqual(await billedIn(app), { amount: "135.0000", currency: "EUR" });
  const totalFor = async () => Money.from({ amount: "8.02", currency: "EUR" });
  const cheap = await openInvoicing({ fakes: [fake(pricing, { totalFor })] });
  assert.deepEqual(await billedIn(cheap), { amount: "8.0200", currency: "EUR" });
});

test("an invoice is sent once, also if two do it at the same moment, only by whoever may, and stays as it was sent", async () => {
  const company = await app.workspace();
  const { accountant, draft, stateOf } = await harborIn(company);
  const invoice = await draft();
  const worker = await company.member({ roles: ["worker"] });
  assert.deepEqual(await codeOf(await worker.post(`/invoices/${invoice}/send`)), [403, "access.denied"]);
  // The step itself belongs to no person, so there is no way around the route.
  const around = await accountant.post(`/api/v1/invoices/${invoice}/send`, { headers: { "if-match": '"1"' } });
  assert.deepEqual(await codeOf(around), [403, "access.denied"]);
  assert.equal(await stateOf(invoice), "draft");

  const both = await Promise.all([1, 2].map(() => accountant.post(`/invoices/${invoice}/send`)));
  assert.deepEqual(both.map(({ status }) => status).sort(), [204, 409]);
  assert.deepEqual(await codeOf(await accountant.post(`/invoices/${invoice}/send`)), [409, "state.not_allowed"]);
  assert.equal(await stateOf(invoice), "open");

  const change = { headers: { "if-match": '"2"' }, body: { total: { amount: "12.00", currency: "EUR" } } };
  const changed = await accountant.patch(`/api/v1/invoices/${invoice}`, change);
  assert.deepEqual(await codeOf(changed), [403, "access.denied"]);
  assert.deepEqual((await accountant.get("invoice", invoice)).total, { amount: "120.0000", currency: "EUR" });
});

test("a payment counts once, and only if the message is signed", async () => {
  const company = await app.workspace();
  const { accountant, draft } = await harborIn(company);
  const invoice = await draft();
  await accountant.post(`/invoices/${invoice}/send`);
  const tell = (id: string, about: string, isSigned = true) =>
    company.stranger.post("/webhooks/stripe", {
      body: { id, type: "invoice.paid", data: { object: { metadata: { invoice: about } } } },
      ...(isSigned && { signed: true }),
    });
  assert.deepEqual(await codeOf(await tell("evt_1", invoice, false)), [401, "auth.required"]);
  assert.equal((await tell("evt_1", invoice)).status, 204);
  assert.equal((await tell("evt_1", invoice)).status, 204);
  // Made, sent and paid: the second message has changed nothing.
  const { status, version } = await accountant.get("invoice", invoice);
  assert.deepEqual([status, version], ["paid", 3]);
  assert.deepEqual(await codeOf(await tell("evt_2", accountant.member)), [404, "data.not_found"]);
});

test("the ready-made address of an invoice also says where to pay it, once it is sent", async () => {
  const company = await app.workspace();
  const { accountant, draft } = await harborIn(company);
  const invoice = await draft();
  const shown = async () => (await (await accountant.get(`/api/v1/invoices/${invoice}`)).json()) as { payAt?: string };
  assert.equal((await shown()).payAt, undefined);
  await accountant.post(`/invoices/${invoice}/send`);
  assert.equal((await shown()).payAt, `https://pay.example.com/${invoice}`);
  const worker = await company.member({ roles: ["worker"] });
  assert.deepEqual(await codeOf(await worker.get(`/api/v1/invoices/${invoice}`)), [403, "access.denied"]);
});

test("the export is a file for accountants, ten times an hour, and its limit holds for no other address", async () => {
  const company = await app.workspace();
  const { accountant, project, draft } = await harborIn(company);
  const invoice = await draft();
  const answer = await accountant.get("/exports/invoices.csv");
  assert.equal(answer.headers.get("content-type"), "text/csv; charset=utf-8");
  assert.equal(answer.headers.get("content-disposition"), 'attachment; filename="invoices.csv"');
  const line = `${invoice},2026-02-01,draft,120.0000,EUR`;
  assert.equal(await answer.text(), `invoice,due,status,amount,currency\n${line}\n`);
  const all = [invoice];
  while (all.length < 201) {
    all.push(await draft()); // One more than a page has.
  }
  const [, ...lines] = (await (await accountant.get("/exports/invoices.csv")).text()).trimEnd().split("\n");
  assert.deepEqual(lines.map((one) => one.split(",")[0]).sort(), all.sort());

  const worker = await company.member({ roles: ["worker"] });
  assert.deepEqual(await codeOf(await worker.get("/exports/invoices.csv")), [403, "access.denied"]);
  assert.deepEqual(await codeOf(await company.stranger.get("/exports/invoices.csv")), [401, "auth.required"]);
  for (let count = 3; count <= 10; count += 1) {
    assert.equal((await accountant.get("/exports/invoices.csv")).status, 200);
  }
  assert.equal((await accountant.get("/exports/invoices.csv")).status, 429);
  assert.equal((await accountant.get(`/projects/${project}/summary`)).status, 200);
});
