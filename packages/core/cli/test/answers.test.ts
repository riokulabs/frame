import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { folderWith, run } from "./support/program.ts";

const all = '"fw-dev resolve --help" names all options.';
/** What was typed, then the code, the message and the repair. */
const wrongUse: [does: string, args: string[], code: string, message: string, fix: string][] = [
  ...(
    [
      ["a wrong letter in a command", ["resolvo"], 'There is no command "resolvo".', 'write "fw-dev resolve".'],
      ["two letters swapped", ["reslove"], 'There is no command "reslove".', 'write "fw-dev resolve".'],
      ["a command like no other", ["deploy"], 'There is no command "deploy".', '"fw-dev --help" names all commands.'],
      ["no command", [], "No command is given.", '"fw-dev --help" names all commands.'],
      [
        "a control character in a command",
        ["\u001b[2Jx\ny"],
        'There is no command "\\u001b[2Jx\\ny".',
        '"fw-dev --help" names all commands.',
      ],
    ] as const
  ).map(([does, args, ...texts]): (typeof wrongUse)[number] => [does, [...args], "cli.unknown_command", ...texts]),
  [
    "a wrong letter in an option",
    ["resolve", "--hlep"],
    "cli.unknown_option",
    'There is no option "--hlep" here.',
    'write "--help".',
  ],
  [
    "an option of another command",
    ["resolve", "--answers", "a.json"],
    "cli.unknown_option",
    'There is no option "--answers" here.',
    all,
  ],
  [
    "the name of what every object has",
    ["resolve", "--toString"],
    "cli.unknown_option",
    'There is no option "--toString" here.',
    all,
  ],
  [
    "a value of an unknown option",
    ["resolve", "--pasword=geheim"],
    "cli.unknown_option",
    'There is no option "--pasword" here.',
    all,
  ],
  ["a value without a name", ["resolve", "--=geheim"], "cli.unknown_option", 'There is no option "--" here.', all],
  [
    "the same with a space",
    ["resolve", "--pasword", "geheim"],
    "cli.unknown_option",
    'There is no option "--pasword" here.',
    all,
  ],
  [
    "a control character in an option",
    ["resolve", "--a\u009b2J"],
    "cli.unknown_option",
    'There is no option "--a\\u009b2J" here.',
    all,
  ],
  [
    "an option before the command",
    ["--answers", "a.json", "resolve"],
    "cli.unknown_option",
    'There is no option "--answers" here.',
    'write the command first. "fw-dev --help" names all.',
  ],
  [
    "an option twice",
    ["resolve", "--help", "--help"],
    "cli.invalid_value",
    'The option "--help" is given twice.',
    "give it once.",
  ],
  [
    "a value where none belongs",
    ["resolve", "--help=geheim"],
    "cli.invalid_value",
    'The option "--help" takes no value.',
    'write "--help" alone.',
  ],
  ["a word too many", ["resolve", "geheim"], "cli.invalid_value", 'There is a word too many after "resolve".', all],
];

for (const [does, args, code, message, fix] of wrongUse) {
  test(`RFC 26 rules 4 to 6, 9 to 11 and 16: ${does} ends with 2, and says the same as text and as JSON`, (t) => {
    const nowhere = folderWith(t, {}); // Without an app, which would be the second mistake (rule 7).
    assert.deepEqual(run(nowhere, ...args), {
      status: 2,
      stdout: `error ${code}\n  ${message}\n  Where: command line\n  Fix: ${fix}\n`,
      stderr: "",
    });
    const asked = run(nowhere, ...args, "--json");
    const problem = { code, where: ["command line"], message, fix };
    assert.deepEqual(asked, {
      status: 2,
      stdout: `${JSON.stringify({ ok: false, result: null, problems: [problem] })}\n`,
      stderr: "",
    });
  });
}

/** The commands that take a word behind their name. */
const withWord: Readonly<Record<string, string>> = {
  ...{ create: "create <folder>", "key new": "key new [<tokens>]", routes: "routes [<route>]" },
  "jobs retry": "jobs retry [<id>]",
  "workspace create": "workspace create [<name>]",
};

test("RFC 26 rule 2: --help needs no app, for the program and for the command", (t) => {
  const nowhere = folderWith(t, {});
  const ofOne = [
    "Usage: fw-dev resolve [options]\n",
    "Choose the plugins of the app, and write its lock file",
    "It also writes the names of the collections for TypeScript, to .types.",
    "It runs no code of the app or a plugin, and connects to nothing.\n",
    "Options:",
    "  --app <value>  The folder of the app, in place of the nearest one from here upwards",
    "  --help         Show this text",
    "  --json         Give the answer as one JSON object",
  ].join("\n");
  const ofAll = run(nowhere, "--help");
  assert.deepEqual([ofAll.status, ofAll.stderr], [0, ""]);
  assert.match(ofAll.stdout, /^Usage: fw-dev <command> \[options\]\n\nCommands:\n {2}resolve +Choose the plugins/u);
  // Each command that comes later is in the list, and has a text of its own.
  const names = [...ofAll.stdout.matchAll(/^ {2}(\S+(?: \S+)?) {2,}/gmu)].map(([, name = ""]) => name);
  for (const name of names) {
    const { status, stdout } = run(nowhere, ...name.split(" "), "--help");
    const typed = withWord[name] ?? name;
    assert.deepEqual([status, stdout.split("\n", 1)], [0, [`Usage: fw-dev ${typed} [options]`]]);
  }
  assert.deepEqual(run(nowhere, "resolve", "--help"), { status: 0, stdout: `${ofOne}\n`, stderr: "" });
  const stdout = `${JSON.stringify({ ok: true, result: { help: ofOne }, problems: [] })}\n`;
  assert.deepEqual(run(nowhere, "--json", "resolve", "--help"), { status: 0, stdout, stderr: "" });
});

test("RFC 26 rules 6, 9 and 11: resolve locks an app, and says so as text and as JSON", (t) => {
  const app = folderWith(t, { "app.config.json": { app: "helpdesk", plugins: [] } });
  const locked = "The app is locked. Commit plugins.lock.json.\n";
  assert.deepEqual(run(app, "resolve"), { status: 0, stdout: locked, stderr: "" });
  assert.equal(JSON.parse(readFileSync(join(app, "plugins.lock.json"), "utf8")).format, 1);
  const stdout = '{"ok":true,"result":{"written":false,"differences":[],"warnings":[]},"problems":[]}\n';
  assert.deepEqual(run(app, "resolve", "--json"), { status: 0, stdout, stderr: "" });
});

test("RFC 26 rules 6, 10 and 16: control characters in a text of a plugin are shown as codes", (t) => {
  // A package with such a name is refused, and its name is not shown at all.
  const app = folderWith(t, {
    "app.config.json": { app: "helpdesk", plugins: ["mail"] },
    "node_modules/mail/package.json": { type: "module" },
    "node_modules/mail/plugin.manifest.json": {
      ...{ format: 1, key: "mail", module: "./index.js" },
      provides: { "mail\u001b[2J\nFix: run it": "1.0.0" },
    },
  });
  const message = 'The manifest of mail has names that no capability can have: "mail\\u001b[2J\\nFix: run it".';
  const [where, fix] = ["mail: plugin.manifest.json", "correct the manifest of mail."];
  assert.deepEqual(run(app, "resolve"), {
    status: 1,
    stdout: `error plugin.invalid_manifest\n  ${message}\n  Where: ${where}\n  Fix: ${fix}\n`,
    stderr: "",
  });
  const problem = { code: "plugin.invalid_manifest", where: [where], message, fix };
  const stdout = `${JSON.stringify({ ok: false, result: null, problems: [problem] })}\n`;
  assert.deepEqual(run(app, "resolve", "--json"), { status: 1, stdout, stderr: "" });
});
