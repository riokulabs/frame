// What the pages in site/data/ say of their examples. It runs in an app that has the files of all of them.
import assert from "node:assert/strict";
import type { TestApp, TestMember, TestWorkspace } from "@unpublished/testing";

const invoice = {
  ...{ customer: "Harbor", email: "a@example.com", due: "2026-02-01" },
  total: { amount: "120.00", currency: "EUR" },
};
const create = async (member: TestMember, name: string, values: object) =>
  String((await member.run(`${name}.create`, values))["id"]);
const jsonOf = async (answer: Response) => (await answer.json()) as Record<string, unknown>;
const codeOf = async (answer: Response) => [answer.status, (await jsonOf(answer))["code"]];
const seen = (version: number) => ({ headers: { "if-match": `"${version}"` } });
const allIn = (company: TestWorkspace) => company.member({ roles: ["all"], name: "Ana" });

export async function collectionsPage(app: TestApp): Promise<void> {
  const ana = await allIn(await app.workspace());
  const id = await create(ana, "customer", { name: "Harbor", code: "H1" });
  const record = await ana.get("customer", id);
  assert.deepEqual([record["kind"], record["since"], record["number"]], ["company", null, 1]);
}

export async function statesPage(app: TestApp): Promise<void> {
  const company = await app.workspace();
  const ana = await allIn(company);
  const id = await create(ana, "offer", { customer: "Harbor" });
  await ana.run("offer.update", { id, total: invoice.total, version: 1 });
  assert.equal((await ana.post(`/api/v1/offers/${id}/send`, seen(2))).status, 200);
  assert.equal((await ana.post(`/offers/${id}/accept-by-phone`)).status, 204);
  assert.deepEqual(await app.settle(), []);
}

export async function savingPage(app: TestApp): Promise<void> {
  const ana = await allIn(await app.workspace());
  const id = await create(ana, "invoice", invoice);
  assert.equal((await ana.post(`/invoices/${id}/postpone`, { body: { due: "2026-03-01" } })).status, 204);
  const copies = await jsonOf(await ana.post(`/invoices/${id}/repeat`, { body: { times: 3 } }));
  const last = await ana.get("invoice", String((copies["ids"] as string[]).at(-1)));
  assert.equal(last["due"], "2026-06-01");
  const edit = (version: number) =>
    ana.put(`/invoices/${id}/customer`, { body: { customer: "Bridge", seen: version } });
  assert.deepEqual(await codeOf(await edit(1)), [412, "data.version_conflict"]);
  assert.equal((await edit(2)).status, 200);
  assert.equal((await ana.post(`/invoices/${id}/settle`)).status, 204);
  assert.equal((await ana.post("/invoices/settle-oldest")).status, 204);
}

export async function deletingPage(app: TestApp): Promise<void> {
  const ana = await (await app.workspace()).member({ roles: ["accountant"] });
  const id = await create(ana, "invoice", invoice);
  assert.equal((await ana.delete(`/invoices/${id}`)).status, 204);
  assert.deepEqual(await codeOf(await ana.get(`/api/v1/invoices/${id}`)), [404, "data.not_found"]);
  assert.equal((await ana.post(`/invoices/${id}/bring-back`)).status, 204);
  assert.equal((await ana.get("invoice", id))["customer"], "Harbor");
}

export async function historyPage(app: TestApp): Promise<void> {
  const ana = await allIn(await app.workspace());
  const id = await create(ana, "invoice", invoice);
  await ana.post(`/invoices/${id}/settle`);
  const [newest] = (await (await ana.get(`/invoices/${id}/history`)).json()) as unknown[];
  assert.partialDeepStrictEqual(newest, {
    ...{ action: "invoice.settle", who: "Ana" },
    fields: [{ field: "status", old: "open", new: "paid" }],
  });
}

export async function moneyPage(app: TestApp): Promise<void> {
  const ana = await allIn(await app.workspace());
  const id = await create(ana, "invoice", invoice);
  assert.deepEqual(await jsonOf(await ana.get(`/invoices/${id}/with-tax`)), {
    net: { amount: "120", currency: "EUR" },
    tax: { amount: "22.8", currency: "EUR" },
    gross: { amount: "142.8", currency: "EUR" },
  });
}

export async function bookingPage(app: TestApp): Promise<void> {
  const company = await app.workspace();
  const all = await allIn(company);
  const ana = await company.member({ roles: ["customer"] });
  const tent = await create(all, "tent", { name: "Large" });
  const book = (from: string, to: string) => ana.post(`/tents/${tent}/book`, { body: { from, to } });
  const first = await jsonOf(await book("2099-01-01T10:00:00Z", "2099-01-02T10:00:00Z"));
  const second = await book("2099-01-02T11:00:00Z", "2099-01-03T10:00:00Z"); // It is being cleaned.
  assert.partialDeepStrictEqual(await second.json(), {
    ...{ title: "It is taken.", status: 409, code: "allocation.taken", fields: ["tent"] },
  });
  assert.equal((await ana.post(`/api/v1/bookings/${first["id"]}/cancel`, seen(1))).status, 200);
  assert.equal((await book("2099-01-01T10:00:00Z", "2099-01-02T09:00:00Z")).status, 200);
}
