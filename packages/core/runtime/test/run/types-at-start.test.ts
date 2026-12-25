// The names for TypeScript at each start in development (RFC 46 rule 14). No app here gets further than to a database that
// is not there, so none listens.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { chmod, readdir, readFile, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { writeTypes } from "@unpublished/runtime";
import { appWith, example, migrated, noServer, production, stopWhenItWaits } from "../support/example-app.ts";

type Variables = Readonly<Record<string, string>>;
const typesIn = (app: string) => join(app, ".types/app.d.ts");

/** Says whether the file is there when the app waits for its database, before it starts anything or listens. */
const script = `import { existsSync } from "node:fs"; import { runApp } from "@unpublished/runtime"; ${stopWhenItWaits}
  process.on("SIGTERM", () => console.log(existsSync(process.argv[1] + "/.types/app.d.ts") ? "with" : "without"));
  await runApp(process.argv[1]);`;
async function start(app: string, variables: Variables = noServer) {
  const child = spawn(process.execPath, ["--input-type=module", "--eval", script, app], {
    ...{ cwd: import.meta.dirname, env: { PATH: process.env["PATH"], ...variables }, timeout: 20_000 },
  });
  const output = { stdout: "", stderr: "" };
  for (const name of ["stdout", "stderr"] as const) {
    child[name].setEncoding("utf8").on("data", (text: string) => {
      output[name] += text;
    });
  }
  const [status] = await once(child, "close");
  const said = output.stderr.match(/^(?:error|warning|waiting) \S+$/gmu) ?? [];
  return { status, stdout: output.stdout.trim(), said };
}
async function namesIn(app: string): Promise<string[]> {
  const text = await readFile(typesIn(app), "utf8");
  return [...text.matchAll(/^ {4}"([^"]+)": /gmu)].map(([, name]) => name ?? "");
}
const all = ["core.member", "customer", "message", "team", "ticket"];
const waits = "waiting database.unavailable";

const { APP__CORE__ENVIRONMENT: word, ...address } = noServer;
const lines = (variables: Variables) =>
  Object.entries(variables)
    .map(([name, value]) => `${name}=${value}\n`)
    .join("");
const inFile = {
  ...{ environment: word, databaseEngine: "postgres", databaseHost: "127.0.0.1", databasePort: 1 },
  ...{ databaseName: "helpdesk", databaseUser: "helpdesk_app" },
};

test("RFC 46 rule 14: the file is there before anything is started, wherever the word for development stands", async () => {
  const [withEnv, withVariables, withFile] = await Promise.all([
    appWith({ ...example, ".env": lines(noServer) }).then(migrated),
    appWith(example).then(migrated),
    appWith({ ...example, "computer.json": { core: inFile } }).then(migrated),
  ]);
  const ended = await Promise.all([
    start(withEnv, {}),
    start(withVariables),
    start(withFile, { APP_SETTINGS_FILE: join(withFile, "computer.json") }),
  ]);
  const good = { status: 0, stdout: "with", said: [waits] };
  assert.deepEqual(ended, [good, good, good]);
  assert.deepEqual(await Promise.all([withEnv, withVariables, withFile].map(namesIn)), [all, all, all]);
});

test("RFC 46 rule 14: in production nothing is written, also for test, no word, and a database from elsewhere", async () => {
  const { APP__CORE__DATABASE_NAME: _, ...withoutName } = noServer;
  const cases: [name: string, variables: Variables, core: object][] = [
    ["production", { ...address, APP__CORE__ENVIRONMENT: "production" }, {}],
    ["test", { ...address, APP__CORE__ENVIRONMENT: "test" }, {}],
    ["no word", address, {}],
    ["elsewhere", withoutName, { databaseName: "helpdesk" }],
  ];
  const ended = await Promise.all(
    cases.map(async ([name, variables, core]) => {
      const config = { ...example["app.config.json"], settings: { core } };
      const app = await migrated(await appWith({ ...example, "app.config.json": config }));
      return [name, await start(app, { ...production, ...variables }), existsSync(join(app, ".types"))];
    }),
  );
  const good = { status: 0, stdout: "without", said: [waits] };
  assert.deepEqual(
    ended,
    cases.map(([name]) => [name, good, false]),
  );
});

test("RFC 46 rule 14: an app with a mistake in an action does not start, and its file is new", async () => {
  const app = await appWith({
    ...example,
    "package.json": { type: "module" },
    "actions/reply.js":
      'export const a = { kind: "action", name: "ticket.reply", summary: "", input: {}, output: {}, risk: "low", run() {} };',
  });
  await migrated(app);
  await writeTypes(app);
  const long = new Date("2026-01-02T03:04:05Z");
  await utimes(typesIn(app), long, long);
  const refused = { status: 1, stdout: "", said: ["error action.invalid_definition"] };
  assert.deepEqual(await start(app), refused);
  assert.deepEqual((await stat(typesIn(app))).mtime, long); // The same text is not written again.
  const fields = [{ id: "fld_note_text", name: "text", type: "text", personal: false }];
  const note = { format: 1, id: "col_note", name: "note", plural: "notes", scope: "workspace", fields };
  await writeFile(join(app, "schema/note.json"), JSON.stringify(note));
  assert.deepEqual((await start(app)).status, 1);
  assert.deepEqual(await namesIn(app), ["core.member", "customer", "message", "note", "team", "ticket"]);
});

test("RFC 46 rule 14: a mistake in a schema file is reported once, and the old file stays", async () => {
  const app = await migrated(await appWith(example));
  await writeTypes(app);
  await writeFile(join(app, "schema/ticket.json"), "{");
  assert.deepEqual(await start(app), { status: 1, stdout: "", said: ["error schema.invalid_json"] });
  assert.deepEqual(await namesIn(app), all);
});

test("RFC 46 rules 12 and 14: a file that cannot be written is a warning, and the app starts", async (t) => {
  const [linked, closed] = await Promise.all([migrated(await appWith(example)), migrated(await appWith(example))]);
  const elsewhere = await appWith({ "theirs.txt": "theirs" });
  const before = await readdir(elsewhere);
  await symlink(elsewhere, join(linked, ".types"));
  await chmod(closed, 0o555);
  t.after(() => chmod(closed, 0o755));
  const warned = "warning app.types_not_written";
  const good = { status: 0, stdout: "without", said: [warned, waits] };
  assert.deepEqual(await start(linked), good);
  assert.deepEqual(await readdir(elsewhere), before);
  if (process.getuid?.() !== 0) {
    const { status, stdout, said } = await start(closed);
    assert.deepEqual([status, stdout, said.some((one) => one === warned), said.at(-1)], [0, "without", true, waits]);
  }
});
