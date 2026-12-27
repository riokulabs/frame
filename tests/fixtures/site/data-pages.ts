// What the pages in site/data/ say of their examples. Each runs in an app with the files of its page.
import assert from "node:assert/strict";
import type { TestApp, TestMember } from "@unpublished/testing";

const invoice = { email: "a@example.com", total: { amount: "120.00", currency: "EUR" }, due: "2026-01-20" };
const create = async (member: TestMember, values: object = {}) =>
  String((await member.run("invoice.create", { customer: "Harbor", ...invoice, ...values }))["id"]);
const jsonOf = async (answer: Response) => (await answer.json()) as Record<string, unknown>;
const codeOf = async (answer: Response) => [answer.status, (await jsonOf(answer))["code"]];
const customersIn = (records: unknown) => (records as { customer: string }[]).map(({ customer }) => customer).sort();

export async function readingPage(app: TestApp): Promise<void> {
  app.clock.set("2026-02-01T09:00:00Z");
  const company = await app.workspace();
  const ana = await company.member({ roles: ["accountant"] });
  const harbor = await create(ana);
  await create(ana, { customer: "Bridge", due: "2026-03-01", total: { amount: "80.50", currency: "EUR" } });
  await create(ana, { customer: "Tower", status: "paid", total: { amount: "10", currency: "USD" } });
  await create(ana, { customer: "Hartmann" });

  const listOf = async (path: `/${string}`) => customersIn(await (await ana.get(path)).json());
  assert.deepEqual(await listOf("/invoices/late"), ["Harbor", "Hartmann"]);
  assert.deepEqual(await listOf("/invoices/not-paid"), ["Bridge", "Harbor", "Hartmann"]);
  // The page says that a test does not move `Date.now()`: for it, February is long ago.
  assert.equal((await listOf("/invoices/old")).length, 4);
  assert.deepEqual(await (await ana.get("/invoices/customers")).json(), ["Bridge", "Harbor", "Hartmann", "Tower"]);
  assert.deepEqual(await jsonOf(await ana.get("/check/conditions")), {
    ...{ equal: 3, oneOf: 2, both: 3, amount: 2, starts: 2, folded: 1, week: 3, made: 4, now: 0 },
    sum: { amount: "320.5000", currency: "EUR" },
    sumAll: { amount: "320.5000", currency: "EUR" },
    sums: [
      { amount: "320.5000", currency: "EUR" },
      { amount: "10.0000", currency: "USD" },
    ],
    first: ["Harbor", "Bridge", "Tower", "Hartmann"],
  });

  const page = await jsonOf(await ana.get("/invoices/pages?limit=3"));
  assert.equal((page["records"] as unknown[]).length, 3);
  const last = await jsonOf(await ana.get(`/invoices/pages?limit=3&after=${encodeURIComponent(String(page["next"]))}`));
  assert.deepEqual([(last["records"] as unknown[]).length, last["next"]], [1, undefined]);
  assert.deepEqual(await codeOf(await ana.get("/invoices/pages?after=x")), [422, "data.page_mark_invalid"]);

  assert.deepEqual(await codeOf(await ana.get("/check/contains")), [422, "data.query_too_large"]);
  assert.deepEqual(customersIn((await jsonOf(await ana.get(`/check/contains/${harbor}`)))["records"]), ["Harbor"]);
  assert.deepEqual(await codeOf(await ana.get("/check/today")), [422, "input.invalid"]);
  assert.deepEqual(await codeOf(await ana.get("/check/undefined")), [500, "system.unexpected"]);
  assert.deepEqual(await jsonOf(await ana.get("/check/exists")), { exists: false });

  const ben = await company.member({ roles: ["clerk"] });
  assert.deepEqual(await jsonOf(await ben.get("/invoices/summary")), { count: 4 });
  assert.equal(((await jsonOf(await ana.get("/invoices/summary")))["total"] as unknown[]).length, 2);
  assert.deepEqual(await codeOf(await ben.get("/check/hidden")), [403, "access.field_denied"]);
  const [shown] = (await (await ben.get("/invoices/not-paid")).json()) as Record<string, unknown>[];
  assert.deepEqual([shown?.["total"], shown?.["restricted"]], [undefined, ["total"]]);
  const cy = await company.member({ roles: ["part"] });
  assert.deepEqual(await codeOf(await cy.get("/check/exists")), [403, "access.denied"]);
}

export async function relationsPage(app: TestApp): Promise<void> {
  const company = await app.workspace();
  const ana = await company.member({ roles: ["accountant"], name: "Ana" });
  const [one, two] = [await create(ana), await create(ana, { customer: "Bridge" })];
  const chair = String((await ana.run("product.create", { name: "Chair" }))["id"]);
  await ana.run("product.create", { name: "Table", madeBy: ana.member });
  const body = { product: chair, pieces: 2, price: { amount: "40.00", currency: "EUR" } };
  const added = await jsonOf(await ana.post(`/invoices/${one}/lines`, { body }));
  await ana.post(`/invoices/${one}/lines`, { body: { ...body, pieces: 1 } });
  const wrong = await ana.post(`/invoices/${one}/lines`, { body: { ...body, product: one } });
  assert.deepEqual(await codeOf(wrong), [404, "data.not_found"]);

  assert.partialDeepStrictEqual(await jsonOf(await ana.get(`/lines/${added["id"]}`)), {
    pieces: 2,
    price: { amount: "40.0000", currency: "EUR" },
    invoice: { customer: "Harbor" },
    product: { name: "Chair", madeBy: null },
  });
  const lines = (await (await ana.get(`/invoices/${one}/lines`)).json()) as { pieces: number }[];
  assert.deepEqual(lines.map(({ pieces }) => pieces).sort(), [1, 2]);
  assert.deepEqual(await jsonOf(await ana.get(`/check/invoices/${one}/sums`)), { pieces: "3", found: 2 });
  assert.equal(await (await ana.get(`/check/lines/${added["id"]}`)).text(), "Chair");
  assert.deepEqual(customersIn(await (await ana.get("/products/Chair/invoices")).json()), ["Harbor"]);
  assert.deepEqual(await jsonOf(await ana.get("/check/lines")), {
    ...{ some: ["Harbor"], every: ["Bridge"], none: ["Bridge"], sorted: 2 },
  });
  assert.deepEqual(await codeOf(await ana.get("/check/dotted")), [422, "input.invalid"]);

  const ben = await company.member({ roles: ["remover"] });
  await assert.rejects(ben.run("product.create", { name: "Lamp", madeBy: ana.member }), { code: "data.not_found" });
  await assert.rejects(ben.run("product.delete", { id: chair, version: 1 }), { code: "data.in_use" });
  assert.equal((await ben.delete(`/check/invoice/${one}`)).status, 204);
  assert.equal((await ana.find({ from: "line" })).records.length, 0);
  assert.equal((await ben.delete(`/check/invoice/${two}`)).status, 204);
  await ben.run("product.delete", { id: chair, version: 1 }); // Nothing points to it any more.
}
