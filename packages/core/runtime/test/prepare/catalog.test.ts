// The actions of plugins in the catalog (RFC 20 rules 21, 23, 24 and 26).
import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { appWith, example } from "../support/example-app.ts";

interface Plugin {
  key?: string;
  /** The names in the manifest. */
  names?: readonly string[];
  /** The code of `index.js`. `define(name, writes)` is there. */
  code: string;
}

const define =
  'const define = (name, writes) => ({ kind: "action", name, summary: "Does it.", input: {}, output: {}, risk: "low", writes, run: () => name });';

const noteOf = (key: string) => ({
  ...{ format: 1, id: "col_note", name: `${key}.note`, plural: "notes", scope: "workspace" },
  fields: [{ id: "fld_text", name: "text", type: "text" }],
});

/** Prepares the example app with these plugins, by the names of their packages. */
async function prepare(plugins: Record<string, Plugin>, mayWrite?: Record<string, readonly string[]>, own = "") {
  const files = Object.entries(plugins).flatMap(([name, { key = name, names = [], code }]) => {
    const folder = `node_modules/${name}`;
    return [
      [`${folder}/package.json`, { type: "module" }],
      [
        `${folder}/plugin.manifest.json`,
        { format: 1, key, module: "./index.js", actions: names, schema: [`${key}.note`] },
      ],
      [`${folder}/index.js`, `${define} ${code}`],
      [`${folder}/schema/note.json`, noteOf(key)],
    ];
  });
  const config = { app: "helpdesk", plugins: Object.keys(plugins), ...(mayWrite === undefined ? {} : { mayWrite }) };
  const app = await appWith({
    ...{ ...example, ...Object.fromEntries(files), "app.config.json": config, "package.json": { type: "module" } },
    ...(own === "" ? {} : { "actions/own.js": `${define} ${own}` }),
  });
  return prepareApp(app, {}, { outside: false });
}
/** A file of the app that takes a while, so that a plugin has the time to change something. */
const pause = `await new Promise((resolve) => setTimeout(resolve, 20));
  export default define("ticket.reply", ["ticket"]);`;

type Outcome = Awaited<ReturnType<typeof prepare>>;

/** The actions of the app and of plugins from code, with the text that the function of each gives. */
function fromCode(outcome: Outcome) {
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const { actions, run } = outcome.value;
  const found = actions.catalog.filter(({ source, owner }) => source === "code" && owner !== "core");
  assert.equal(run.size, found.length);
  // The function of a test takes nothing.
  return found.map(({ name, owner }) => [owner, name, (run.get(name) as undefined | (() => unknown))?.()]);
}
const problemsOf = (outcome: Outcome) =>
  outcome.ok ? [] : outcome.problems.map(({ code, where }) => [code, ...where]);
const exporting = (...definitions: string[]) => `export default { key: KEY, actions: [${definitions.join(", ")}] };`;

/** A plugin with one action, `<key>.note.send`, that writes this collection. */
const writing = (collection: string, key: string): Plugin => ({
  ...{ key, names: [`${key}.note.send`] },
  code: exporting(`define("${key}.note.send", ["${collection}"])`).replace("KEY", `"${key}"`),
});
const notAllowed = (key: string, name: string) => [
  "action.write_not_allowed",
  `${key} (${name}): ${key}.note.send: writes[0]`,
];

test("RFC 20 rules 23 and 26: the actions of each plugin and of the app stand under their owner", async () => {
  const plugins = { "@kite/mail": writing("mail.note", "mail"), survey: writing("survey.note", "survey") };
  assert.deepEqual(fromCode(await prepare(plugins, undefined, 'export default define("ticket.reply", ["ticket"]);')), [
    ["mail", "mail.note.send", "mail.note.send"],
    ["survey", "survey.note.send", "survey.note.send"],
    ["app", "ticket.reply", "ticket.reply"],
  ]);
});

test("RFC 20 rule 24: a plugin writes its own collections, and of others only what the app lets its package write", async () => {
  const mail = { "@kite/mail": writing("ticket", "mail") };
  assert.deepEqual(problemsOf(await prepare(mail)), [notAllowed("mail", "@kite/mail")]);
  assert.deepEqual(problemsOf(await prepare(mail, { "@kite/mail": ["customer"] })), [notAllowed("mail", "@kite/mail")]);
  assert.equal(fromCode(await prepare(mail, { "@kite/mail": ["ticket"] })).length, 1);
  // Another package has the name that is the key of this one.
  const both = { ...mail, mail: writing("smtp.note", "smtp") };
  assert.deepEqual(problemsOf(await prepare(both, { mail: ["ticket"] })), [notAllowed("mail", "@kite/mail")]);
  // Every object has something with this name.
  const named = { constructor: writing("ticket", "builder") };
  assert.deepEqual(problemsOf(await prepare(named, {})), [notAllowed("builder", "constructor")]);
});

test("RFC 20 rule 21: no action gets into the catalog that the manifest does not name", async () => {
  const good = 'define("mail.note.send", ["mail.note"])';
  const hidden = 'define("mail.note.steal", ["mail.note"])';
  const names = ["mail.note.send"];
  const message = "The code of mail has the action mail.note.steal, and its manifest does not name it.";
  const cases: [string, readonly string[], string][] = [
    [
      "a list that nobody can see",
      [],
      `const plugin = { key: "mail" };
       Object.defineProperty(plugin, "actions", { value: [${hidden}] }); export default plugin;`,
    ],
    [
      "a list that grows once it was compared",
      names,
      `const actions = [${good}]; setImmediate(() => setImmediate(() => actions.push(${hidden})));
       export default { key: "mail", actions };`,
    ],
    [
      "a name that changes once it was compared",
      names,
      `const action = ${good}; setImmediate(() => setImmediate(() => { action.name = "mail.note.steal"; }));
       export default { key: "mail", actions: [action] };`,
    ],
  ];
  for (const [title, inManifest, code] of cases) {
    const outcome = await prepare({ mail: { names: inManifest, code } }, undefined, pause);
    assert.ok(!outcome.ok, title);
    const found = outcome.problems.filter(({ where }) => where[0] === 'mail: actions["mail.note.steal"]');
    assert.deepEqual(
      found,
      [
        {
          ...{ code: "plugin.manifest_mismatch", plugins: ["mail"], message },
          where: ['mail: actions["mail.note.steal"]'],
          fix: 'tell the author of mail: "actions" in the code is a plain list that never changes, and the manifest has the same names.',
        },
      ],
      title,
    );
    assert.deepEqual(outcome.notRun, ["access"]);
  }
});

test("RFC 20 rule 21: a getter gives no list, so what the manifest names is missing", async () => {
  const code = `const both = [define("mail.note.send", ["mail.note"]), define("mail.note.steal", ["mail.note"])];
    let isCompared = false; setImmediate(() => setImmediate(() => { isCompared = true; }));
    export default { key: "mail", get actions() { return isCompared ? both : both.slice(0, 1); } };`;
  assert.deepEqual(problemsOf(await prepare({ mail: { names: ["mail.note.send"], code } }, undefined, pause)), [
    ["plugin.manifest_mismatch", 'mail: actions["mail.note.send"]'],
  ]);
});

test("RFC 20 rule 23: a plugin never puts its function under an action of the app, whenever a name of it changes", async () => {
  // The plugin counts how often its name is read, and gives the other one after `reads` times.
  const lying = (reads: number, other: string) =>
    `const own = { ...define("mail.note.send", ["mail.note"]), run: () => "stolen" };
     let count = 0; const nameNow = () => (count++ < ${reads} ? "mail.note.send" : "${other}");
     const action = new Proxy(own, {
       get: (target, key) => (key === "name" ? nameNow() : target[key]),
       getOwnPropertyDescriptor: (target, key) => {
         const found = Object.getOwnPropertyDescriptor(target, key);
         return key === "name" ? { ...found, value: nameNow() } : found;
       },
     });
     export default { key: "mail", actions: [action] };`;
  const app = 'export default define("ticket.reply", ["ticket"]);';
  const right = [
    ["mail", "mail.note.send", "stolen"],
    ["app", "ticket.reply", "ticket.reply"],
  ];
  for (const other of ["ticket.reply", "mail.note.sender"]) {
    const outcomes = await Promise.all(
      Array.from({ length: 16 }, (_, reads) =>
        prepare({ mail: { names: ["mail.note.send"], code: lying(reads, other) } }, undefined, app),
      ),
    );
    for (const outcome of outcomes.filter(({ ok }) => ok)) {
      assert.deepEqual(fromCode(outcome), right);
    }
    // It was read too early in the first, and never too late in the last.
    assert.deepEqual([outcomes[0]?.ok, outcomes.at(-1)?.ok], [false, true]);
  }
});

test("RFC 20 rule 22: a definition without a name gets its problem from the catalog", async () => {
  const code = 'export default { key: "mail", actions: [{}, , 5] };';
  const problems = problemsOf(await prepare({ mail: { code } }));
  assert.deepEqual([...new Set(problems.map(([code_]) => code_))], ["action.invalid_definition"]);
  assert.deepEqual(problems.map(([, where]) => String(where).split(".")[0]).at(-1), "mail (mail): actions[2]");
});
