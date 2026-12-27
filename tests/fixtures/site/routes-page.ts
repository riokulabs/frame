// What site/core/routes.md says of its examples. It runs in an app that has the files of that page.
import assert from "node:assert/strict";
import type { TestApp } from "@unpublished/testing";

const invoice = {
  customer: "Harbor <b>",
  email: "harbor@example.com",
  total: { amount: "120.00", currency: "EUR" },
  due: "2026-02-01",
};
const codeOf = async (answer: Response) => [answer.status, ((await answer.json()) as { code: string }).code];

export async function checkRoutesPage(app: TestApp): Promise<void> {
  const company = await app.workspace();
  const ana = await company.member({ roles: ["accountant"], name: "Ana" });
  const ben = await company.member({ roles: ["agent"] });
  const { stranger } = company;
  assert.deepEqual(await (await stranger.get("/hello/Ana")).json(), { message: "Hello Ana!" });

  const live = await ana.get("/invoices/live");
  assert.deepEqual([live.status, live.headers.get("content-type")], [200, "text/event-stream; charset=utf-8"]);
  await live.body?.cancel();

  const twice = { body: invoice, headers: { "idempotency-key": "k1" } };
  const made = await ana.post("/invoices", twice);
  const { id } = (await made.json()) as { id: string };
  assert.deepEqual([made.status, made.headers.get("location")], [201, `/invoices/${id}`]);
  assert.deepEqual(await (await ana.post("/invoices", twice)).json(), { id });
  const other = { ...twice, body: { ...invoice, customer: "Bridge" } };
  assert.deepEqual(await codeOf(await ana.post("/invoices", other)), [422, "request.key_reused"]);

  const wrong = (await (await ana.get("/invoices?limit=0&page=2")).json()) as Record<string, unknown>;
  assert.partialDeepStrictEqual(wrong, {
    title: "What stands behind the ? of this address is wrong.",
    status: 422,
    code: "input.invalid",
    faults: [
      { field: "limit", expected: "a whole number from 1 to 100" },
      { field: "page", expected: "no field with this name" },
    ],
  });

  const page = await ana.get(`/invoices/${id}/page`);
  assert.equal(await page.text(), "<h1>Harbor &lt;b&gt;</h1><p>€120.00</p>");
  assert.match(page.headers.get("content-security-policy") ?? "", /script-src 'none'/u);
  assert.equal(await (await ana.get("/invoices.csv")).text(), 'customer,due,status\n"Harbor <b>",2026-02-01,open');
  assert.equal(await (await ana.get("/welcome")).text(), "Welcome, Ana!");
  assert.equal(await (await stranger.get("/welcome")).text(), "Welcome, stranger!");
  assert.deepEqual(await (await ana.get("/invoices/unpaid")).json(), {
    count: 1,
    total: { amount: "120.0000", currency: "EUR" },
  });

  assert.equal((await ana.post(`/invoices/${id}/settle`)).status, 204);
  const again = await ana.post(`/invoices/${id}/settle`);
  assert.partialDeepStrictEqual(await again.json(), {
    title: "This invoice is paid already.",
    status: 409,
    code: "action.refused",
  });

  // Around the check of the route: only with a right that the page tells people not to give.
  const editor = await company.member({ roles: ["editor"] });
  const { version } = await editor.get("invoice", id);
  const reopen = { body: { status: "open" }, headers: { "if-match": `"${version}"` } };
  assert.deepEqual(await codeOf(await ana.patch(`/api/v1/invoices/${id}`, reopen)), [403, "access.denied"]);
  assert.equal((await editor.patch(`/api/v1/invoices/${id}`, reopen)).status, 200);

  const unreadable = { body: "{", headers: { "content-type": "application/json" } };
  assert.deepEqual(await codeOf(await ana.post("/invoices", unreadable)), [400, "request.invalid"]);
  const large = { body: { ...invoice, customer: "x".repeat(1_100_000) } };
  assert.deepEqual(await codeOf(await ana.post("/invoices", large)), [413, "request.too_large"]);
  assert.deepEqual(await codeOf(await stranger.get("/invoices")), [401, "auth.required"]);
  assert.deepEqual(await codeOf(await ben.post("/invoices", { body: invoice })), [403, "access.denied"]);
  assert.deepEqual(await codeOf(await ben.get(`/invoices/${id}`)), [404, "data.not_found"]);
  assert.deepEqual(await codeOf(await ana.get("/nothing")), [404, "request.unknown_address"]);
  assert.deepEqual(await codeOf(await ana.delete("/invoices")), [405, "request.wrong_method"]);
  for (let count = 0; count < 60; count += 1) {
    await stranger.get("/hello/Ana");
  }
  const late = await stranger.get("/hello/Ana");
  assert.ok(Number(late.headers.get("retry-after")) > 0);
  assert.deepEqual(await codeOf(late), [429, "limit.exceeded"]);
}
