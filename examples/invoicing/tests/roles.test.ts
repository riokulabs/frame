// Who sees what. Each test has companies of its own.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestClient } from "@unpublished/testing";
import { openInvoicing } from "./invoicing-app.ts";

const app = await openInvoicing();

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

test("a worker changes and deletes their own times, and nobody else's", async () => {
  const company = await app.workspace();
  const accountant = await company.member({ roles: ["accountant"] });
  const ben = await company.member({ roles: ["worker"] });
  const eva = await company.member({ roles: ["worker"] });
  // Sees every time, so only the right to change can hold them back.
  const both = await company.member({ roles: ["worker", "accountant"] });
  const { project } = await recordsOf(accountant);
  const [his, hers] = [
    await ben.run("time.create", { project, day: "2026-01-05", minutes: 90 }),
    await eva.run("time.create", { project, day: "2026-01-05", minutes: 30 }),
  ].map(({ id }) => String(id)) as [string, string];
  for (const [member, code] of [
    [ben, "data.not_found"],
    [both, "access.denied"],
  ] as const) {
    await assert.rejects(member.run("time.update", { id: hers, version: 1, minutes: 5 }), { code });
  }
  await assert.rejects(ben.run("time.delete", { id: hers }), { code: "data.not_found" });
  await assert.rejects(both.run("time.delete", { id: hers }), { code: "access.denied" });
  await assert.rejects(ben.get("time", hers), { code: "data.not_found" });
  const { minutes, version } = await eva.get("time", hers);
  assert.deepEqual([minutes, version], [30, 1]);

  await ben.run("time.update", { id: his, version: 1, minutes: 60 });
  assert.equal((await ben.get("time", his)).minutes, 60);
  await ben.run("time.delete", { id: his });
  await assert.rejects(ben.get("time", his), { code: "data.not_found" });
});

test("a project that has times stays, and the answer says why", async () => {
  const company = await app.workspace();
  const accountant = await company.member({ roles: ["accountant"] });
  const ben = await company.member({ roles: ["worker"] });
  const customer = await accountant.run("customer.create", { name: "Port Authority", email: "port@example.com" });
  const { id } = await accountant.run("project.create", { name: "Harbor", customer: customer.id });
  const time = await ben.run("time.create", { project: id, day: "2026-01-05", minutes: 90 });
  await assert.rejects(accountant.run("project.delete", { id }), { code: "data.in_use", message: /time/ });
  await ben.run("time.delete", { id: time.id });
  await accountant.run("project.delete", { id });
  await assert.rejects(accountant.get("project", String(id)), { code: "data.not_found" });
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
