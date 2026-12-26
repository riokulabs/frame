// What of an app follows an event, from its files to the prepared app.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { appWith, example } from "../support/example-app.ts";

const contracts = join(import.meta.dirname, "../../../contracts");
const plain = { format: 1, fields: [{ id: "fld_text", name: "text", type: "text" }] };

async function prepare(code: string) {
  const app = await appWith({
    ...example,
    "package.json": { type: "module" },
    "schema/note.json": { ...plain, id: "col_note", name: "note", plural: "notes", scope: "workspace" },
    "schema/country.json": { ...plain, id: "col_country", name: "country", plural: "countries", scope: "global" },
    "actions/send.ts": `import { defineAction } from "@unpublished/contracts";
export const send = defineAction("note.send", { summary: "x", input: {}, output: {}, risk: "low", emits: ["note.sent"], async run() { return {}; } });`,
    "jobs/follow.ts": `import { on } from "@unpublished/contracts";\nconst nothing = () => {};\n${code}`,
  });
  mkdirSync(join(app, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(contracts, join(app, "node_modules/@unpublished/contracts"));
  return prepareApp(app, {}, { outside: false });
}

test("events of code and the four of each collection can be followed, several times too, in the order of the files", async () => {
  const outcome = await prepare(`export const one = on("note.sent", nothing);
export const two = on(["note.created", "note.updated", "note.deleted", "note.restored", "note.sent"], nothing);`);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const { follows } = outcome.value;
  assert.deepEqual(
    [...follows].map(([event, all]) => [event, all.length]),
    [["note.sent", 2], ...["created", "updated", "deleted", "restored"].map((word) => [`note.${word}`, 1])],
  );
  assert.equal(follows.get("note.sent")?.[0]?.file, "jobs/follow.ts");
});

test("a wrong event or code is refused at the start, all at once, with what could be meant", async () => {
  const outcome = await prepare(`export const none = on([], nothing);
export const many = on(Array.from({ length: 21 }, (_, index) => "note.sent" + index), nothing);
export const twice = on(["note.sent", "note.sent"], nothing);
export const number = on(5 as never, nothing);
export const code = on("note.sent", "nothing" as never);
export const typo = on("note.sentt", nothing);
export const member = on("core.member.created", nothing);
export const global = on("country.created", nothing);`);
  assert.ok(!outcome.ok);
  const problems = outcome.problems.map(({ code, where, fix }) => [code, where[0], fix] as const);
  const list = 'write one name such as "invoice.paid", or a list of 1 to 20 without a repeat.';
  const at = (name: string, entry = "events") => `jobs/follow.ts: ${name}: ${entry}`;
  assert.deepEqual(
    problems.map(([code, where]) => [code, where]),
    [
      ...["none", "many", "twice", "number"].map((name) => ["job.invalid_definition", at(name)]),
      ["job.invalid_definition", at("code", "follow")],
      ...["typo", "member", "global"].map((name) => ["job.unknown_event", at(name)]),
    ],
  );
  assert.deepEqual([problems[0]?.[2], problems[5]?.[2]], [list, 'write "note.sent".']);
});

test("one that no file exports is refused, because nothing would follow", async () => {
  const outcome = await prepare('on("note.sent", nothing);');
  assert.ok(!outcome.ok);
  const [problem] = outcome.problems;
  assert.equal(problem?.code, "job.invalid_definition");
  assert.match(problem?.message ?? "", /defines the on "note\.sent", and no file exports it/u);
});
