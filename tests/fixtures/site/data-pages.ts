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
  const next = await ana.get("customer", await create(ana, "customer", { name: "Tower", code: "T1" }));
  assert.equal(next["number"], 2);
  const again = await ana.post("/api/v1/customers", { body: { name: "Bridge", code: "H1" } });
  assert.deepEqual(await codeOf(again), [409, "data.conflict"]);
  const list = await ana.get("/api/v1/customers?filter[name]=Harbor");
  assert.deepEqual(await codeOf(list), [400, "request.invalid"]); // The name is personal.
}

export async function statesPage(app: TestApp): Promise<void> {
  const company = await app.workspace();
  const ana = await allIn(company);
  const id = await create(ana, "offer", { customer: "Harbor" });
  assert.deepEqual(await codeOf(await ana.post(`/api/v1/offers/${id}/send`, seen(1))), [422, "input.invalid"]);
  await ana.run("offer.update", { id, total: invoice.total, version: 1 });
  const early = await ana.post(`/offers/${id}/accept-by-phone`);
  assert.deepEqual(await codeOf(early), [409, "state.not_allowed"]);
  assert.equal((await ana.post(`/api/v1/offers/${id}/send`, seen(2))).status, 200);
  assert.equal((await ana.post(`/offers/${id}/accept-by-phone`)).status, 204);
  assert.deepEqual(await app.settle(), []);
  const late = await ana.patch(`/api/v1/offers/${id}`, { body: { reason: "x" }, ...seen(4) });
  assert.deepEqual(await codeOf(late), [409, "data.locked"]);
  assert.deepEqual(await codeOf(await ana.delete(`/api/v1/offers/${id}`, seen(4))), [409, "data.locked"]);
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
  const unlocked = await ana.post("/check/unlocked");
  assert.deepEqual(await codeOf(unlocked), [428, "data.version_required"]);
  assert.deepEqual(await codeOf(await ana.post(`/check/${id}/undeclared`)), [500, "action.undeclared"]);
  assert.equal((await ana.post(`/invoices/${id}/settle`)).status, 204);
  assert.deepEqual(await codeOf(await ana.post(`/invoices/${id}/settle`)), [409, "action.refused"]);
  assert.equal((await ana.post("/invoices/settle-oldest")).status, 204);
  assert.equal(
    (await ana.find({ from: "invoice", where: { field: "status", op: "eq", value: "paid" } })).records.length,
    2,
  );
  const answer = await ana.get(`/api/v1/invoices/${id}`);
  assert.equal(answer.headers.get("etag"), '"4"');
}

export async function deletingPage(app: TestApp): Promise<void> {
  const company = await app.workspace();
  const ana = await company.member({ roles: ["accountant"] });
  const id = await create(ana, "invoice", invoice);
  assert.equal((await ana.delete(`/invoices/${id}`)).status, 204);
  assert.deepEqual(await codeOf(await ana.get(`/api/v1/invoices/${id}`)), [404, "data.not_found"]);
  assert.equal((await ana.post(`/invoices/${id}/bring-back`)).status, 204);
  assert.equal((await ana.get("invoice", id))["customer"], "Harbor");

  const all = await allIn(company);
  const tent = await create(all, "tent", { name: "Large" });
  await all.post(`/tents/${tent}/book`, { body: { from: "2099-01-01T10:00:00Z", to: "2099-01-02T10:00:00Z" } });
  assert.deepEqual(await codeOf(await all.delete(`/api/v1/tents/${tent}`, seen(1))), [409, "data.in_use"]);
}

export async function historyPage(app: TestApp): Promise<void> {
  const company = await app.workspace();
  const ana = await allIn(company);
  const id = await create(ana, "invoice", invoice);
  await ana.post(`/invoices/${id}/settle`);
  const [newest] = (await (await ana.get(`/invoices/${id}/history`)).json()) as unknown[];
  assert.partialDeepStrictEqual(newest, {
    ...{ action: "invoice.settle", who: "Ana" },
    fields: [{ field: "status", old: "open", new: "paid" }],
  });
  const over = await jsonOf(await ana.get(`/api/v1/invoices/${id}/.history`));
  assert.equal((over["entries"] as unknown[]).length, 2);
  const part = await company.member({ roles: ["part"] });
  assert.deepEqual(await codeOf(await part.get(`/check/${id}/history`)), [403, "access.denied"]);
}

export async function moneyPage(app: TestApp): Promise<void> {
  const ana = await allIn(await app.workspace());
  const id = await create(ana, "invoice", invoice);
  assert.deepEqual(await jsonOf(await ana.get(`/invoices/${id}/with-tax`)), {
    net: { amount: "120", currency: "EUR" },
    tax: { amount: "22.8", currency: "EUR" },
    gross: { amount: "142.8", currency: "EUR" },
  });
  assert.deepEqual(await jsonOf(await ana.get("/check/money")), {
    ...{ three: "59.97", plus: "24.99", compare: -1, sum: "24.98", empty: "0", share: "33.33", decimal: "0.15" },
    ...{ en: "€120.00", de: "120,00\u00a0€" },
    rules: { up: ["2.35", "2.36", "-2.35"], even: ["2.34", "2.36", "-2.34"], zero: ["2.34", "2.35", "-2.34"] },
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
  assert.equal((await book("2099-01-02T12:00:00Z", "2099-01-03T10:00:00Z")).status, 200);
  assert.equal((await ana.post(`/api/v1/bookings/${first["id"]}/cancel`, seen(1))).status, 200);
  assert.equal((await book("2099-01-01T10:00:00Z", "2099-01-02T09:00:00Z")).status, 200);
}
