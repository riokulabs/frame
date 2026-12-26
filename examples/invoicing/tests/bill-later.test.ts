// The draft that is written a week after somebody has asked for it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { harborIn, openInvoicing } from "./invoicing-app.ts";

const app = await openInvoicing();

test("it bills the work of the whole week, once", async () => {
  const company = await app.workspace();
  const { accountant, project } = await harborIn(company);
  const worker = await company.member({ roles: ["worker"] });
  const work = (minutes: number) => worker.run("time.create", { project, minutes, day: "2026-01-05" });
  const drafts = async () => (await accountant.find({ from: "invoice" })).records.map(({ total, due }) => [total, due]);
  await work(60);
  const body = { due: "2026-02-01" };
  assert.equal((await accountant.post(`/projects/${project}/invoices/next-week`, { body })).status, 204);
  await work(30);
  assert.deepEqual([await app.settle({ after: "6 days" }), await drafts()], [[], []]);
  const all = [[{ amount: "135.0000", currency: "EUR" }, "2026-02-01"]];
  assert.deepEqual([await app.settle({ after: "1 day" }), await drafts()], [[], all]);
  assert.deepEqual([await app.settle({ after: "30 days" }), await drafts()], [[], all]);
  assert.equal((await worker.post(`/projects/${project}/invoices/next-week`, { body })).status, 403);
});
