// Where no new app is made, and what the program says then (RFC 26 rules 7, 13 and 42).
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { newApp } from "../src/commands/new-app/new-app.ts";
import { isForeign, placeFor } from "../src/commands/new-app/place.ts";
import { folderWith, run, runBeside } from "./support/program.ts";

test("RFC 26 rule 42: (S) through a link, the printed folder is the one whose owners were looked at", (t) => {
  const above = folderWith(t, { "real/a.json": 1 });
  symlinkSync("real", join(above, "link"));
  const { stdout } = run(above, "create", "link/desk", "--engine=postgres", "--json");
  const { folder, next } = JSON.parse(stdout).result;
  assert.deepEqual([folder, next[0].commands[0]], [join(above, "real/desk"), `cd '${join(above, "real/desk")}'`]);
});

test("RFC 26 rule 42: (S) a folder with anything in it stays as it was", async (t) => {
  const above = folderWith(t, { "desk/a.json": 1, file: 2, "hidden/.git": 3, "outside.txt": "mine" });
  const refused = async (name: string) => {
    const place = await placeFor(join(above, name), newApp(name, "postgres"));
    assert.deepEqual([name, !place.ok && place.problem.code], [name, "cli.folder_not_empty"]);
  };
  const { status, stdout } = run(above, "create", "desk", "--engine=postgres");
  const text = "There is something here already, and a new app needs an empty folder. Nothing was changed.";
  const expected = `error cli.folder_not_empty\n  ${text}\n  Where: ${join(above, "desk")}\n  Fix: choose another folder.\n`;
  assert.deepEqual([status, stdout], [1, expected]);
  await refused("file");
  await refused("hidden");
  // With the mark of a `create` that was stopped, but with something that it never writes.
  const left = async (name: string, make: (folder: string) => void) => {
    mkdirSync(join(above, name));
    writeFileSync(join(above, name, ".creating"), "");
    make(join(above, name));
    await refused(name);
  };
  await left("more", (folder) => writeFileSync(join(folder, "notes.txt"), "mine"));
  await left("below", (folder) => {
    mkdirSync(join(folder, "schema"));
    writeFileSync(join(folder, "schema/customer.json"), "mine");
  });
  await left("link", (folder) => symlinkSync("../outside.txt", join(folder, "package.json")));
  await left("link-to-folder", (folder) => symlinkSync("..", join(folder, "schema")));
  mkdirSync(join(above, "link-as-mark"));
  symlinkSync("../outside.txt", join(above, "link-as-mark/.creating"));
  await refused("link-as-mark");
  assert.equal(readFileSync(join(above, "outside.txt"), "utf8"), '"mine"');
  assert.deepEqual(readdirSync(join(above, "more")), [".creating", "notes.txt"]);
});

test("RFC 26 rule 42: (S) a folder of another user, or one below it, is refused before anything is written", async (t) => {
  const folder = folderWith(t, {});
  const own = process.getuid?.() ?? 0;
  for (const place of [folder, join(folder, "new")]) {
    const found = await placeFor(place, [], own + 1);
    assert.deepEqual([found.ok, !found.ok && found.problem.code], [false, "cli.foreign_folder"]);
  }
  assert.deepEqual(readdirSync(folder), []);
  assert.deepEqual(
    [
      isForeign(1000, [1000], [1000, 0]),
      isForeign(1000, [0], [0]),
      isForeign(1000, [], [1001, 0]),
      isForeign(1000, [undefined], [0]),
      isForeign(1000, [], [undefined]),
      isForeign(0, [1000], [0]),
      isForeign(undefined, [undefined], [undefined]),
    ],
    [false, true, true, true, true, true, false],
  );
});

test("RFC 26 rules 7 and 13: what is wrong with the call is said, and nothing is made", async (t) => {
  const above = folderWith(t, {});
  const said = async (...args: string[]) => {
    const { status, stdout, stderr } = await runBeside(above, ["create", ...args]);
    assert.equal(stderr, "");
    return [status, ...stdout.trimEnd().split("\n")];
  };
  const missing = (what: string, fix: string) => [
    ...[3, "error cli.missing_value", `  "${what}" is missing, and nobody is there who could be asked.`],
    ...["  Where: command line", `  Fix: ${fix}`],
  ];
  assert.deepEqual(
    await said("--engine=postgres"),
    missing("<folder>", 'write "fw-dev create <folder>", with the name of a new one.'),
  );
  assert.deepEqual(await said("desk"), missing("--engine", 'write "--engine=" and the value.'));
  assert.deepEqual(await said("desk", "--engine=mysql"), [
    ...[2, "error cli.invalid_value", '  "--engine" names no database that an app can use.'],
    ...["  Where: command line: --engine", '  Fix: write "--engine=postgres" or "--engine=mariadb".'],
  ]);
  assert.deepEqual((await said("desk", "geheim", "--engine=postgres")).slice(0, 3), [
    ...[2, "error cli.invalid_value", '  There is a word too many after "create".'],
  ]);
  assert.deepEqual((await said("desk", "--app=other", "--engine=postgres")).slice(0, 2), [
    2,
    "error cli.unknown_option",
  ]);
  assert.deepEqual((await said("de\nsk", "--engine=postgres")).slice(0, 2), [2, "error cli.invalid_value"]);
  assert.deepEqual((await said("not/there", "--engine=postgres")).slice(0, 3), [
    ...[2, "error cli.invalid_value", "  The folder above it is not there, or you may not look into it."],
  ]);
  assert.deepEqual(readdirSync(above), []);
  assert.match(run(above, "create", "--help").stdout, /^Usage: fw-dev create <folder> \[options\]\n/u);
});

test("RFC 26 rule 42: a place where nobody may write is no fault of the program", {
  skip: process.getuid?.() === 0,
}, (t) => {
  const above = folderWith(t, {});
  chmodSync(above, 0o500);
  const { status, stdout } = run(above, "create", "desk", "--engine=postgres");
  chmodSync(above, 0o700);
  assert.deepEqual([status, stdout.split("\n")[0]], [2, "error cli.invalid_value"]);
});
