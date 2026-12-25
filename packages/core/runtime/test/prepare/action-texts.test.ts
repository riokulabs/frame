// What a person reads who wrote an action wrong, each text whole.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { appWith, example } from "../support/example-app.ts";

const contracts = join(import.meta.dirname, "../../../contracts");
const parts = 'summary: "S", input: {}, output: {}, risk: "low", run: async () => ({})';
const action = (more: string, name = "customer.register") => `defineAction("${name}", { ${parts}, ${more} })`;

/** The problems of an app with this action, exported as `register`: each with its message, its place and its fix. */
async function problemsOf(code: string): Promise<unknown[][]> {
  const folder = await appWith({
    ...{ ...example, "package.json": { type: "module" } },
    "actions/register.js":
      'import { defineAction, number, state } from "@unpublished/contracts";\n' + `export const register = ${code};`,
  });
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(contracts, join(folder, "node_modules/@unpublished/contracts"));
  const outcome = await prepareApp(folder, {}, { outside: false });
  return outcome.ok ? [] : outcome.problems.map(({ message, where, fix }) => [message, ...where, fix]);
}

const at = "actions/register.js: customer.register";
const verb =
  "A verb is at most 40 letters and digits that begin with a small letter, and no name that the framework or JavaScript uses.";
const cases: [what: string, code: string, ...problem: [message: string, where: string, fix: string]][] = [
  [
    "a name with a wrong form",
    action("", "customer.sign-up"),
    'name of the export register is "customer.sign-up", and no action can have that name.',
    "actions/register.js: actions[0]: name",
    `write a collection, a dot and a verb, such as "ticket.reply". ${verb}`,
  ],
  [
    "no name in front",
    `defineAction({ name: "customer.register", ${parts} })`,
    "name is missing.",
    "actions/register.js: actions[0]: name",
    'write it first, before the object: defineAction("customer.register", { ... }).',
  ],
  [
    "no name at all",
    `defineAction({ ${parts} })`,
    "name is missing.",
    "actions/register.js: actions[0]: name",
    'write it first, before the object: defineAction("ticket.reply", { ... }).',
  ],
  [
    "a role that is not there",
    action('runsAs: "clerk"'),
    'There is no role "clerk" for this action.',
    `${at}: runsAs`,
    "write the name of a role in access/.",
  ],
  [
    "a state in the input",
    action('input: { s: state("ticket.status") }'),
    "input.s is a state, and that can only stand in an output.",
    `${at}: input.s`,
    "take it out, or to ask for one of several texts, write choice({ options: [...] }).",
  ],
  [
    "a number of the framework in the input",
    action("input: { n: number() }"),
    "input.n is a number, and that can only stand in an output.",
    `${at}: input.n`,
    "take it out, or write integer().",
  ],
  [
    "an event without a collection",
    action('emits: ["registered"]'),
    "customer.register says that it emits registered, and an event of this app has another form.",
    `${at}: emits[0]`,
    'write a collection of this app, a dot and a word of your own, such as "customer.registered".',
  ],
  [
    "a field that is not there",
    action('writes: ["customer.phone"]'),
    "customer.register says that it writes customer.phone, which does not exist.",
    `${at}: writes[0]`,
    "write one of these: customer, customer.name.",
  ],
  [
    "a collection that is not there",
    action('writes: ["client"]'),
    "customer.register says that it writes client, which does not exist.",
    `${at}: writes[0]`,
    "write one of these: customer, message, team, ticket.",
  ],
  [
    "something else in actions/",
    "() => {}",
    'This file exports "register", and no function of the framework gave that, so it would have no effect.',
    "actions/register.js",
    "write it with the function for it, such as defineAction, defineHook, defineRole, route, around, service or singleton. What files only share stands outside of actions/, hooks/, jobs/, access/, routes/, services/ or features/.",
  ],
];
for (const [what, code, ...problem] of cases) {
  test(`${what}: one problem that says what to write`, async () => {
    assert.deepEqual(await problemsOf(code), [problem]);
  });
}
