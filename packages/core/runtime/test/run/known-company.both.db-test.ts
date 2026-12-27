// What a server knows of its companies from the requests before, also while their list cannot be asked.
// It runs once: what it shows does not depend on the server.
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
