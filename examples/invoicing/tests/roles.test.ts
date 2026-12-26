// Who sees what. Each test has companies of its own.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { type TestClient, testApp } from "@unpublished/testing";

const app = await testApp(join(import.meta.dirname, ".."));

/** One of each, always with the same names. */
async function recordsOf(accountant: TestClient) {
  const customer = await accountant.run("customer.create", { name: "Port Authority", email: "port@example.com" });
  const project = await accountant.run("project.create", { name: "Harbor", customer: customer.id });
  const total = { amount: "120.00", currency: "EUR" };
  const invoice = await accountant.run("invoice.create", { project: project.id, total, due: "2026-02-01" });
  return { customer: String(customer.id), project: String(project.id), invoice: String(invoice.id) };
}

test("a worker sees their own times, and no invoices", async () => {
  const company = await app.workspace();
  const accountant = await company.member({ roles: ["accountant"] });
  const ben = await company.member({ roles: ["worker"] });
  const eva = await company.member({ roles: ["worker"] });
  const { project } = await recordsOf(accountant);
  await ben.run("time.create", { project, day: "2026-01-05", minutes: 90 });
  await eva.run("time.create", { project, day: "2026-01-05", minutes: 30 });
  const minutesFor = async (member: TestClient) =>
    (await member.find({ from: "time", sort: ["minutes"] })).records.map(({ minutes }) => minutes);
  assert.deepEqual([await minutesFor(ben), await minutesFor(eva)], [[90], [30]]);
  assert.deepEqual(await minutesFor(accountant), [30, 90]);
  await assert.rejects(ben.find({ from: "invoice" }), { code: "access.denied" });
});

test("a company finds and changes nothing of another one, also by its ID", async () => {
  const ana = await (await app.workspace()).member({ roles: ["accountant"] });
  const tom = await (await app.workspace()).member({ roles: ["accountant"] });
  const [hers, his] = [await recordsOf(ana), await recordsOf(tom)];
  const changes = {
    customer: { name: "Mine now" },
    project: { name: "Mine now" },
    invoice: { due: "2030-01-01" },
  };
  for (const kind of ["customer", "project", "invoice"] as const) {
    const found = await tom.find({ from: kind });
    assert.deepEqual(
      found.records.map(({ id }) => id),
      [his[kind]],
    );
    await assert.rejects(tom.get(kind, hers[kind]), { code: "data.not_found" });
    const change = { id: hers[kind], version: 1, ...changes[kind] };
    await assert.rejects(tom.run(`${kind}.update`, change), { code: "data.not_found" });
    // The same change by herself, so it was refused for the company and not for its form.
    await ana.run(`${kind}.update`, change);
  }
});
