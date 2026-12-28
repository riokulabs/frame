// Which events a plugin may follow: those of records that it may read, all of them, and those to which the app has agreed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { appWith, example } from "../support/example-app.ts";

const name = "@kite/diary";
interface Given {
  readonly events: readonly string[];
  readonly grants?: readonly unknown[];
  readonly config?: object;
  readonly files?: Readonly<Record<string, string>>;
}
async function problemsOf({ events, grants = [], config = {}, files = {} }: Given) {
  const folder = await appWith({
    ...example,
    "package.json": { type: "module" },
    "app.config.json": { app: "helpdesk", plugins: [name], mayUse: { [name]: ["ticket.read"] }, ...config },
    [`node_modules/${name}/package.json`]: { type: "module" },
    [`node_modules/${name}/plugin.manifest.json`]: {
      ...{ format: 1, framework: "~0.0.0", key: "diary", module: "./index.js", follows: events },
      runsAs: { role: "diary.system", grants },
    },
    [`node_modules/${name}/index.js`]: `export default { key: "diary", contributes: [{ kind: "on", name: "", events: ${JSON.stringify(events)}, follow() {} }] };`,
    ...files,
  });
  const prepared = await prepareApp(folder, {}, { outside: false });
  return prepared.ok ? [] : prepared.problems.map(({ code, message }) => `${code}: ${message}`);
}
const whole = ["ticket.read"];
const updated = ["ticket.updated"];

test("(S) a plugin that would hear of records that it may not read stops the app", async () => {
  assert.deepEqual(await problemsOf({ events: updated, grants: whole }), []);
  const where = { field: "status", op: "eq", value: "open" };
  const restriction = `export const onlyOpen =
    { kind: "restriction", right: "ticket.read", written: { message: "Only open ones.", must: ({ record }) => record.status.eq("open") } };`;
  const refused: readonly (readonly [string, Given, RegExp])[] = [
    ["no grant", { events: updated }, /job\.invalid_definition: .* no grant for "ticket\.read" without a condition/u],
    ["a condition", { events: updated, grants: [{ right: "ticket.read", where }] }, /without a condition/u],
    ["no yes of the app", { events: updated, grants: whole, config: { mayUse: {} } }, /access\.needs_yes/u],
    [
      "a restriction",
      { events: updated, grants: whole, files: { "access/only-open.ts": restriction } },
      /job\.invalid_definition: .* the app has a restriction for reading ticket/u,
    ],
  ];
  for (const [what, given, message] of refused) {
    const problems = await problemsOf(given);
    assert.equal(problems.length, 1, `${what}: ${problems.join("\n")}`);
    assert.match(problems[0] ?? "", message, what);
  }
});

test("(S) an event that an action names needs the yes of the app, by its name", async () => {
  const warn = `export const warn = { kind: "action", name: "ticket.warn", summary: "Warns.", input: {}, output: {},
    risk: "low", emits: ["ticket.warned"], run() {} };`;
  const given = { events: ["ticket.warned"], grants: whole, files: { "actions/warn.ts": warn } };
  const mayUse = { [name]: whole };
  const [problem = "", ...others] = await problemsOf(given);
  assert.match(problem, /^access\.needs_yes: The plugin diary follows ticket\.warned\./u);
  assert.deepEqual(others, []);
  assert.deepEqual(await problemsOf({ ...given, config: { mayUse, mayHear: { [name]: ["ticket.warned"] } } }), []);
  const [unknown = ""] = await problemsOf({ ...given, config: { mayUse, mayHear: { [name]: ["ticket.warnt"] } } });
  assert.match(unknown, /access\.needs_yes/u);
});
