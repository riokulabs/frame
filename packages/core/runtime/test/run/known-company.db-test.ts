// What a server knows of its companies from the requests before, also while their list cannot be asked.
import assert from "node:assert/strict";
import { test } from "node:test";
import { codeOf, twoCompanies } from "./support/two-companies.ts";

test("(S) what a server remembers for one company counts in no other, and a new company is there within seconds", async (t) => {
  const { ask, signIn, create, companies, send } = await twoCompanies(t);
  const cookie = await signIn("ana");
  const page = await ask("/w/acme/api/v1/projects?limit=2", { cookie });
  const [, next = assert.fail(String(page.headers.link))] = /<([^>]+)>/u.exec(String(page.headers.link)) ?? [];
  assert.match(next, /^\/w\/acme\//u);
  assert.equal((await ask(next, { cookie })).json.records.length, 2);
  const inBirch = await ask(next.replace("/w/acme/", "/w/birch/"), { cookie });
  assert.deepEqual(codeOf(inBirch), [422, "data.page_mark_invalid"]);

  const asked = () => ask("/w/dune/shown");
  assert.deepEqual(codeOf(await asked()), [404, "data.not_found"]);
  const dune = await create("dune");
  assert.ok(!Object.values(companies).includes(dune));
  // A message names it by its ID, and nobody has asked for that before.
  assert.equal((await send("/paid", { id: "m1", company: dune, amount: 1 })).status, 200);
  const end = performance.now() + 8000; // A name that was not there is kept for 5 seconds.
  while ((await asked()).status !== 200) {
    assert.ok(performance.now() < end, "the new company is not there");
    await new Promise((goOn) => setTimeout(goOn, 250));
  }
});

test("(S) while the control database is away, whoever signed in hears that the server is busy, and the rest goes on", async (t) => {
  const { ask, signIn, tokenFor, companies, send, cutControl, payments } = await twoCompanies(t);
  const cookie = await signIn("ben");
  const token = await tokenFor("acme");
  const invented = `${token.slice(0, -4)}AAAA`;
  // The server knows Acme from these, and has never heard of Birch.
  assert.equal((await ask("/totals", { token })).status, 200);
  assert.equal((await ask("/w/acme/shown")).status, 200);
  cutControl(true);
  const forAcme = { id: "m1", company: companies.acme, amount: 1 };
  for (const [what, answer, ...heard] of [
    ["a sign-in", await ask("/w/acme/totals", { cookie }), 503, "system.busy"],
    ["a sign-in at a company that is not known here", await ask("/w/birch/totals", { cookie }), 503, "system.busy"],
    [
      "signing in",
      await ask("/.auth/sign-in", { body: { address: "kim@example.com", password: "any" } }),
      503,
      "system.busy",
    ],
    ["a token", await ask("/totals", { token }), 200, undefined],
    ["an invented token", await ask("/totals", { token: invented }), 401, "auth.required"],
    ["a message", await send("/paid", forAcme), 200, undefined],
    [
      "a message for the other",
      await send("/paid", { ...forAcme, company: companies.birch }),
      503,
      "workspace.unavailable",
    ],
    ["an open route", await ask("/w/acme/shown"), 200, undefined],
    ["an open route of the other", await ask("/w/birch/shown"), 503, "workspace.unavailable"],
    ["an open route without a company", await ask("/hello"), 200, undefined],
  ] as const) {
    assert.deepEqual(codeOf(answer), heard, what);
  }
  assert.deepEqual([(await payments("acme")).names, (await payments("birch")).names], [["m1"], []]);

  cutControl(false);
  const end = performance.now() + 10_000; // A connection that was cut is noticed at its next use.
  while ((await ask("/w/acme/totals", { cookie })).status !== 200) {
    assert.ok(performance.now() < end, "it did not work again");
    await new Promise((goOn) => setTimeout(goOn, 50));
  }
});
