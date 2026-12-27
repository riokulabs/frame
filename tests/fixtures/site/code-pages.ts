// What the pages about services, clients, actions and hooks say of their examples. Each runs in an app with the files of its page.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type { TestApp, TestMember } from "@unpublished/testing";

const invoice = {
  customer: "Harbor",
  email: "Harbor@Example.com",
  total: { amount: "120.10", currency: "EUR" },
  due: "2026-02-01",
};
const create = async (member: TestMember) => String((await member.run("invoice.create", invoice))["id"]);
const codeOf = async (answer: Response) => [answer.status, ((await answer.json()) as { code: string }).code];

export async function servicesPage(app: TestApp): Promise<void> {
  const company = await app.workspace();
  const ana = await company.member({ roles: ["accountant"] });
  const id = await create(ana);
  assert.deepEqual(await (await ana.get("/customers/Harbor/open")).json(), { amount: "120.1000", currency: "EUR" });
  const agent = await company.member({ roles: ["agent"] });
  assert.deepEqual(await codeOf(await agent.post(`/invoices/${id}/settle`)), [403, "access.denied"]);
}

export async function clientsPage(app: TestApp): Promise<void> {
  const ana = await (await app.workspace()).member({ roles: ["accountant"] });
  const id = await create(ana);
  const signature = createHmac("sha256", "only-for-this-computer").update(id).digest("hex");
  const link = `https://pay.example.com/${id}?signature=${signature}`;
  assert.deepEqual(await (await ana.get(`/invoices/${id}/link`)).json(), { link });
  assert.equal(await (await ana.get("/exports/note")).text(), "Noted.");
}

export async function actionsPage(app: TestApp): Promise<void> {
  const company = await app.workspace();
  const ana = await company.member({ roles: ["accountant"] });
  const ben = await company.member({ roles: ["clerk"] });
  const id = await create(ana);
  const over = await ben.post(`/api/v1/invoices/${id}/extend`, { body: { due: "2026-03-01" } });
  assert.deepEqual([over.status, await over.json()], [200, { due: "2026-03-01" }]);
  assert.deepEqual(await (await ben.post(`/invoices/${id}/week`)).json(), { due: "2026-03-08" });
  const update = await ben.patch(`/api/v1/invoices/${id}`, { body: { due: "2026-03-01" } });
  assert.deepEqual(await codeOf(update), [403, "access.denied"]);
}

export async function hooksPage(app: TestApp): Promise<void> {
  const ana = await (await app.workspace()).member({ roles: ["accountant"] });
  for (let count = 0; count < 3; count += 1) {
    await create(ana);
  }
  const fourth = await ana.post("/api/v1/invoices", { body: invoice });
  assert.partialDeepStrictEqual(await fourth.json(), {
    title: "This customer has three open invoices already.",
    status: 409,
    hook: "app.open-limit",
  });
}
