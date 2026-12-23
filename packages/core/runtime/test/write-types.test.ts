import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import files, { chmod, lstat, mkdir, readdir, readFile, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { writeTypes } from "@unpublished/runtime";
import { appWith, example } from "./support/example-app.ts";

const execute = promisify(execFile);
const all = ["core.member", "customer", "message", "team", "ticket"];
/** The names in a file that is whole. What the text says about each is for the tests of `typesOf`. */
async function namesIn(path: string) {
  const text = await readFile(path, "utf8");
  assert.ok(text.startsWith("// Written from the schema files.") && text.endsWith("\n  }\n}\n"), text);
  return [...text.matchAll(/^ {4}"([^"]+)": /gm)].map(([, name]) => name);
}
const typesIn = (app: string) => join(app, ".types/app.d.ts");
const written = { ok: true, value: { written: true } };
const long = new Date("2026-01-02T03:04:05Z");

async function assertNotWritten(app: string, reason: string) {
  assert.deepEqual(await writeTypes(app), {
    ok: false,
    problems: [
      {
        code: "app.types_not_written",
        message: `The names of the collections were not written for TypeScript: ${reason}.`,
        where: [join(app, ".types")],
        fix: "remove what stands at .types, or let the app write there.",
      },
    ],
    notRun: [],
  });
}

test("RFC 46 rules 8 and 12: writes the names, runs no code of the app, and Git sees nothing of it", async () => {
  const app = await appWith({ ...example, "actions/reply.js": 'throw new Error("it ran");' });
  assert.deepEqual(await writeTypes(app), written);
  assert.deepEqual(await namesIn(typesIn(app)), all);
  assert.deepEqual((await readdir(join(app, ".types"))).sort(), [".gitignore", "app.d.ts"]);
  await execute("git", ["init", "--quiet", app]);
  const { stdout } = await execute("git", ["-C", app, "status", "--porcelain", "--untracked-files=all"]);
  assert.ok(stdout.includes("?? app.config.json") && !stdout.includes(".types"), stdout);
});

test("RFC 46 rule 13: the collection of a plugin stands in the file of the app", async () => {
  const id = { id: "col_ticket", name: "desk.ticket" };
  const app = await appWith({
    "package.json": { type: "module" },
    "app.config.json": { app: "helpdesk", plugins: ["desk"] },
    "node_modules/desk/package.json": { type: "module" },
    "node_modules/desk/plugin.manifest.json": { format: 1, key: "desk", module: "./index.js", schema: ["desk.ticket"] },
    "node_modules/desk/schema/ticket.json": {
      ...{ format: 1, ...id, plural: "tickets", scope: "workspace" },
      fields: [{ id: "fld_text", name: "text", type: "text" }],
    },
  });
  assert.deepEqual(await writeTypes(app), written);
  assert.deepEqual(await namesIn(typesIn(app)), ["core.member", "desk.ticket"]);
});

test("RFC 46 rules 9 and 11: the same text is not written again, and a collection that is gone is gone", async () => {
  const app = await appWith(example);
  await writeTypes(app);
  await utimes(typesIn(app), long, long);
  assert.deepEqual(await writeTypes(app), { ok: true, value: { written: false } });
  assert.deepEqual((await stat(typesIn(app))).mtime, long);
  await rm(join(app, "schema/message.json"));
  assert.deepEqual(await writeTypes(app), written);
  assert.deepEqual(await namesIn(typesIn(app)), ["core.member", "customer", "team", "ticket"]);
});

test("RFC 46 rule 10: with a mistake in a schema file, its problem comes back and the old file stays", async () => {
  const app = await appWith(example);
  await writeTypes(app);
  const old = await readFile(typesIn(app), "utf8");
  await writeFile(join(app, "schema/ticket.json"), "{");
  const refused = await writeTypes(app);
  assert.deepEqual(refused.ok ? [] : refused.problems.map(({ code }) => code), ["schema.invalid_json"]);
  assert.equal(await readFile(typesIn(app), "utf8"), old);
  const never = await appWith({ ...example, "schema/ticket.json": "{" });
  assert.equal((await writeTypes(never)).ok, false);
  assert.ok(!(await readdir(never)).includes(".types"));
});

test("RFC 46 rule 11: a process that ends before the last step leaves the old file whole", async () => {
  const app = await appWith(example);
  await mkdir(join(app, ".types"));
  await writeFile(typesIn(app), "old");
  const program = `import files from "node:fs/promises";
    import { syncBuiltinESMExports } from "node:module";
    files.rename = () => process.exit(7);
    syncBuiltinESMExports();
    const { writeTypes } = await import(${JSON.stringify(import.meta.resolve("@unpublished/runtime"))});
    await writeTypes(process.argv[1]);`;
  const ended = execute(process.execPath, ["--input-type=module", "--eval", program, app]);
  await assert.rejects(ended, { code: 7 });
  assert.equal(await readFile(typesIn(app), "utf8"), "old");
  // TypeScript reads everything in the folder that ends in `.ts`.
  assert.deepEqual(
    (await readdir(join(app, ".types"))).filter((name) => name.endsWith(".ts")),
    ["app.d.ts"],
  );
  assert.deepEqual(await writeTypes(app), written);
  assert.deepEqual(await namesIn(typesIn(app)), all);
});

test("RFC 46 rule 11: calls at the same moment leave one whole file and nothing beside it", async () => {
  const app = await appWith(example);
  const answers = await Promise.all(Array.from({ length: 8 }, () => writeTypes(app)));
  assert.deepEqual(
    answers.filter(({ ok }) => !ok),
    [],
  );
  assert.deepEqual(await namesIn(typesIn(app)), all);
  assert.deepEqual((await readdir(join(app, ".types"))).sort(), [".gitignore", "app.d.ts"]);
});

test("RFC 46 rule 12: nothing is written where a link or a file stands in the place of the folder", async () => {
  const app = await appWith(example);
  const elsewhere = await appWith({ "app.d.ts": "theirs" });
  const before = await readdir(elsewhere);
  await symlink(elsewhere, join(app, ".types"));
  await assertNotWritten(app, "it is no ordinary folder");
  assert.deepEqual(await readdir(elsewhere), before);
  assert.equal(await readFile(join(elsewhere, "app.d.ts"), "utf8"), "theirs");
  await rm(join(app, ".types"));
  await writeFile(join(app, ".types"), "a file");
  await assertNotWritten(app, "it is no ordinary folder");
  assert.equal(await readFile(join(app, ".types"), "utf8"), "a file");
});

test("RFC 46: a link in the place of the file is replaced, and what it leads to stays", async () => {
  const app = await appWith(example);
  await writeTypes(app);
  await files.rename(typesIn(app), join(app, "theirs.txt"));
  await symlink(join(app, "theirs.txt"), typesIn(app));
  await utimes(join(app, "theirs.txt"), long, long);
  assert.deepEqual(await writeTypes(app), written); // Although it leads to the same text.
  assert.ok((await lstat(typesIn(app))).isFile());
  assert.deepEqual(await namesIn(typesIn(app)), all);
  assert.deepEqual((await stat(join(app, "theirs.txt"))).mtime, long);
});

test("RFC 46 rule 12: what the system refuses comes as its code alone, and no piece is left", async (t) => {
  const app = await appWith(example);
  await mkdir(typesIn(app), { recursive: true });
  await assertNotWritten(app, "EISDIR");
  assert.deepEqual(await readdir(join(app, ".types")), ["app.d.ts"]);
  const closed = await appWith(example);
  t.mock.method(files, "rename", async () => {
    throw Object.assign(new Error("EACCES: permission denied, rename '/secret'"), { code: "EACCES" });
  });
  await assertNotWritten(closed, "EACCES");
});

test("RFC 46 rule 12: an app that may not write in its folder says so", {
  skip: process.getuid?.() === 0,
}, async (t) => {
  const app = await appWith(example);
  await chmod(app, 0o555);
  t.after(() => chmod(app, 0o755));
  await assertNotWritten(app, "EACCES");
});
