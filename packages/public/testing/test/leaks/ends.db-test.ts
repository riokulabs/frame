// A process that ends halfway, an action without an answer, and an app without actions (S-024.2, RFC 33 rules 34, 35 and 43).
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { databasesOfTheKit, setup } from "../support/relay.ts";
import { action, check, deskWith, foundIn, linesOf } from "./support/desk.ts";

const nothing = "input: {}, output: {}";
const isBirch = 'ctx.newId().slice(19, 23) === "8080"';

test("(S) S-024.2: an action that ends the process of one world, and one without an answer, are named, and the others are tried", async () => {
  const ends = action("ticket.end", nothing, `if (${isBirch}) process.exit(3); return {};`);
  const waits = action("ticket.wait", nothing, "await new Promise(() => {}); return {};");
  const report = await check(await deskWith({ actions: [ends, waits] }), 1_000);
  assert.equal(report.result, "failed");
  assert.deepEqual(report.untested, [
    { owner: "app", name: "ticket.end", why: "its process ended" },
    { owner: "app", name: "ticket.wait", why: "no answer" },
  ]);
  // Those of the collection: to create a ticket, to change, to delete and to restore one.
  assert.equal(report.tried.actions, 4);
  assert.deepEqual(await databasesOfTheKit(), []);
});

test("(S) S-024.2: an app that cannot start fails with its own problem, and one without an action has nothing tried", async () => {
  const files = { "schema/ticket.json": { format: 1 } };
  const broken = await check(await deskWith({ files }));
  assert.equal(broken.result, "failed");
  assert.ok(broken.problems.length > 0 && foundIn(broken).every(([code = ""]) => String(code).startsWith("schema.")));

  const empty = await deskWith({});
  rmSync(`${empty}/schema`, { recursive: true });
  const report = await check(empty);
  assert.deepEqual([report.result, report.problems], ["untested", []]);
  assert.equal(linesOf(report)[2], "  0 collections, 0 relations, 0 actions and 0 requests tried");
});

test("S-024.2: an error that ends the run stands in the report, with the first line of its text", async () => {
  const samples = `export default { get "ticket.create"() { throw new TypeError("Thrown on purpose.\\nAnd more."); } };`;
  const { result, problems } = await check(await deskWith({ samples }));
  assert.deepEqual(
    [result, problems.map(({ code, message }) => [code, message])],
    ["failed", [["leak.untested", "The run failed with TypeError: Thrown on purpose."]]],
  );
  assert.deepEqual(await databasesOfTheKit(), []);
});

test("S-024.2: without a server the result is untested, and it says so", async (t) => {
  const { APP_TEST_SETUPS_FILE: file } = process.env;
  t.after(() => {
    process.env.APP_TEST_SETUPS_FILE = file;
  });
  const folder = await deskWith({});
  delete process.env.APP_TEST_SETUPS_FILE;
  const report = await check(folder);
  assert.deepEqual([report.result, report.setups], ["untested", []]);
  assert.deepEqual(foundIn(report), [["test.no_setup", "APP_TEST_SETUPS_FILE"]]);
  assert.ok(setup.engine);
});
