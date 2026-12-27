// Where no new app is made, and what the program says then (RFC 26 rules 7, 13 and 42).
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { newApp } from "../src/commands/new-app/new-app.ts";
import { isForeign, placeFor } from "../src/commands/new-app/place.ts";
import { folderWith, run } from "./support/program.ts";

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
