// The pages of a list in an app that runs, over REST: each leads to the next, also after a new start (RFC 27 rules 20 to
// 25, RFC 31 rules 6 and 12, RFC 37 rule 22).
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { ana, codeOf, joined, known, started, tom } from "../support/app-with-rest.ts";
import { appWith, example, migrated, noServer, production } from "../support/example-app.ts";
import { freePort, run } from "../support/started-app.ts";

type Desk = Awaited<ReturnType<typeof started>>;
const names = Array.from({ length: 30 }, (_, index) => `Ticket ${String(index + 1).padStart(2, "0")}`);

/** With 30 tickets, which Ana and Tom may both read. */
async function deskWith(t: TestContext, more: Parameters<typeof started>[2] = {}): Promise<Desk> {
  const desk = await started(t, known, more);
  for (const as of [ana, tom]) {
    await joined(desk.database, desk.workspace, as, "agent");
  }
  for (const name of names) {
    assert.equal((await desk.send("POST", "/api/v1/tickets", { as: ana, body: { name } })).status, 201);
  }
  return desk;
}
const first = "/api/v1/tickets?limit=7&sort=-createdAt";

/** What one page has, and the address to which it leads. */
async function page({ send }: Desk, address: string, as = ana) {
  const { status, headers, json } = await send("GET", address, { as });
  assert.equal(status, 200, JSON.stringify(json));
  const next = /^<([^>]+)>; rel="next"$/.exec(String(headers["link"] ?? ""))?.[1];
  const { pathname, search } = new URL(next ?? "/", "http://localhost");
  const found: string[] = json.records.map(({ name }: { name: string }) => name);
  return { found, more: json.more, mark: json.next, next: next && pathname + search };
}
/** From this address to the last page. */
async function rest(desk: Desk, address: string | undefined): Promise<string[]> {
  const all: string[] = [];
  for (let next = address; next !== undefined; ) {
    const { found, more, ...one } = await page(desk, next);
    assert.deepEqual([more, one.mark !== undefined], [one.next !== undefined, one.next !== undefined]);
    all.push(...found);
    next = one.next;
  }
  return all;
}
const invalid = [422, "data.page_mark_invalid"];

/** Ends the app like a signal, and runs it again on the same folder, port and database. */
async function again(desk: Desk, changed: Parameters<Desk["start"]>[0] = {}): Promise<Desk> {
  desk.tell("SIGTERM");
  assert.equal((await desk.ended).status, 0);
  return { ...desk, ...(await desk.start(changed)) };
}

test("each page leads to the next, also after a new start, and with another secret none does (S)", async (t) => {
  const desk = await deskWith(t);
  const { found, next } = await page(desk, first);
  assert.deepEqual([found.length, typeof next], [7, "string"]);
  assert.deepEqual([...found, ...(await rest(desk, next))].sort(), names);
  assert.deepEqual(codeOf(await desk.send("GET", String(next), { as: tom })), invalid);

  const later = await again(desk);
  assert.deepEqual([...found, ...(await rest(later, next))].sort(), names);
  assert.equal(existsSync(join(desk.folder, ".run/app-key")), false); // It has a secret of its own.

  const other = await again(later, { KEY_OF_THE_APP: "another key for these tests alone" });
  const refused = await other.send("GET", String(next), { as: ana });
  assert.deepEqual(codeOf(refused), invalid);
  assert.match(refused.json.fix, /first page/);
  assert.equal((await rest(other, first)).length, 30);
});

test("in development, an app without a safe secret keeps one that only its owner can read, and shows it nowhere (S)", async (t) => {
  const none = { APP__CORE__APP_KEY: undefined };
  const desk = await deskWith(t, none);
  const path = join(desk.folder, ".run/app-key");
  const key = readFileSync(path, "utf8").trim();
  assert.match(key, /^[\w-]{43}$/);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const { found, next } = await page(desk, first);
  // One that is too short does not count, so the kept one stays.
  const later = await again(desk, { APP__CORE__APP_KEY: "env:KEY_OF_THE_APP", KEY_OF_THE_APP: "short" });
  assert.deepEqual([...found, ...(await rest(later, next))].sort(), names);
  assert.equal(readFileSync(path, "utf8").trim(), key);
  const answer = await later.send("GET", first, { as: ana });
  const everything = JSON.stringify([desk.output, later.output, answer.body, answer.headers]);
  assert.equal(everything.includes(key), false);
});

test("in production, an app without a safe secret does not start, and makes none by itself (S)", async (t) => {
  const { APP__CORE__APP_KEY: _, KEY_OF_THE_APP: _key, ...without } = production;
  const folder = await migrated(await appWith(example));
  for (const [variables, why] of [
    [without, "core.appKey has no value"],
    [{ ...production, KEY_OF_THE_APP: "short" }, "core.appKey is too short to be safe"],
  ] as const) {
    const all = { ...noServer, ...variables, APP__CORE__ENVIRONMENT: "production" };
    const { status, stdout, stderr } = await run(t, folder, await freePort(), all).ended;
    assert.deepEqual([status, stdout], [1, ""]);
    assert.match(stderr, /security\.unsafe_start/);
    assert.ok(stderr.includes(why), stderr);
    assert.equal(existsSync(join(folder, ".run")), false);
  }
});
