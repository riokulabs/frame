// The summary of a project, asked for as the page of the product does it.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { type TestMember, type TestWorkspace, testApp } from "@unpublished/testing";

const app = await testApp(join(import.meta.dirname, ".."));

async function harborIn(company: TestWorkspace) {
  const accountant = await company.member({ roles: ["accountant"] });
  const customer = await accountant.run("customer.create", { name: "Port Authority", email: "port@example.com" });
  const { id } = await accountant.run("project.create", { name: "Harbor", customer: customer.id });
  const bill = async (amount: string, currency: string, isSent = true) => {
    const total = { amount, currency };
    const invoice = await accountant.run("invoice.create", { project: id, total, due: "2026-02-01" });
    if (isSent) {
      await company.system.run("invoice.send", { id: invoice.id, version: 1 });
    }
  };
  return { accountant, bill, address: `/projects/${id}/summary` as const };
}
const codeOf = async (answer: Response) => [answer.status, ((await answer.json()) as { code: string }).code];

test("an accountant gets the number and the sum of all open invoices, and a draft does not count", async () => {
  const { accountant, bill, address } = await harborIn(await app.workspace());
  for (let count = 0; count < 60; count += 1) {
    await bill("1.10", "EUR"); // More than a list shows at once.
  }
  await bill("20.00", "USD");
  await bill("999.00", "EUR", false);
  const answer = await accountant.get(address);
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
  await harbor.bill("120.00", "EUR");
  const worker = await company.member({ roles: ["worker"] });
  assert.deepEqual(await codeOf(await worker.get(harbor.address)), [403, "access.denied"]);
  assert.deepEqual(await codeOf(await company.stranger.get(harbor.address)), [401, "auth.required"]);
  const unpaid = async (member: TestMember, address: `/${string}`) =>
    ((await (await member.get(address)).json()) as { unpaid: number }).unpaid;
  assert.deepEqual(
    [await unpaid(harbor.accountant, harbor.address), await unpaid(its.accountant, its.address)],
    [1, 0],
  );
  assert.deepEqual(await codeOf(await its.accountant.get(harbor.address)), [404, "data.not_found"]);
});
