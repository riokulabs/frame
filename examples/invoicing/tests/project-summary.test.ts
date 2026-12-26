// The summary of a project, asked for as the page of the product does it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { codeOf, harborIn, openInvoicing } from "./invoicing-app.ts";

const app = await openInvoicing();

test("an accountant gets the number and the sum of all open invoices, and a draft does not count", async () => {
  const { accountant, project, draft } = await harborIn(await app.workspace());
  const send = async (invoice: string) => {
    assert.equal((await accountant.post(`/invoices/${invoice}/send`)).status, 204);
  };
  for (let count = 0; count < 60; count += 1) {
    await send(await draft("1.10")); // More than a list shows at once.
  }
  await send(await draft("20.00", "USD"));
  await draft("999.00");
  const answer = await accountant.get(`/projects/${project}/summary`);
  assert.equal(answer.status, 200);
  assert.deepEqual(await answer.json(), {
    name: "Harbor",
    minutes: "0",
    unpaid: 61,
    total: [
      { amount: "66.0000", currency: "EUR" },
      { amount: "20.0000", currency: "USD" },
    ],
  });
});

test("nobody else gets it: no worker, nobody without a sign-in, and no other company", async () => {
  const [company, other] = [await app.workspace(), await app.workspace()];
  const [harbor, its] = [await harborIn(company), await harborIn(other)];
  await harbor.accountant.post(`/invoices/${await harbor.draft()}/send`);
  const address = `/projects/${harbor.project}/summary` as const;
  const worker = await company.member({ roles: ["worker"] });
  assert.deepEqual(await codeOf(await worker.get(address)), [403, "access.denied"]);
  assert.deepEqual(await codeOf(await company.stranger.get(address)), [401, "auth.required"]);
  const unpaidIn = async ({ accountant, project }: typeof harbor) =>
    ((await (await accountant.get(`/projects/${project}/summary`)).json()) as { unpaid: number }).unpaid;
  assert.deepEqual([await unpaidIn(harbor), await unpaidIn(its)], [1, 0]);
  assert.deepEqual(await codeOf(await its.accountant.get(address)), [404, "data.not_found"]);
});
