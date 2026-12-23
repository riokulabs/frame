import assert from "node:assert/strict";
import { symlinkSync, truncateSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readConfig } from "../../src/load/read-config.ts";
import { notLoaded } from "../support/config-problems.ts";
import { makePipe, newFolder, writeFiles } from "../support/plugin-folders.ts";
import { noPipes } from "../support/settings-app.ts";

test("S-011.1 only an ordinary file of at most 1 MiB is read", { skip: noPipes, timeout: 30_000 }, async () => {
  const appWith = (text: string) => {
    const folder = newFolder();
    writeFiles(folder, { "app.config.json": text });
    return folder;
  };
  const right = { ok: true, config: { app: "a", plugins: [] } };
  const largest = `{"app": "a", "plugins": []}`.padEnd(1024 * 1024);
  assert.deepEqual(await readConfig(appWith(largest)), right);
  const tooLarge = (folder: string) =>
    notLoaded(join(folder, "app.config.json"), "The file has more than 1 MiB.", "make it smaller.");
  const larger = appWith(`${largest} `);
  assert.deepEqual(await readConfig(larger), tooLarge(larger));
  const huge = appWith("secret");
  truncateSync(join(huge, "app.config.json"), 2 ** 40); // It only says that it is so large.
  assert.deepEqual(await readConfig(huge), tooLarge(huge));

  const [endless, linked, other] = [newFolder(), newFolder(), appWith(`{"app": "a", "plugins": []}`)];
  makePipe(join(endless, "app.config.json"));
  symlinkSync(join(endless, "app.config.json"), join(linked, "app.config.json"));
  for (const folder of [endless, linked]) {
    const place = join(folder, "app.config.json");
    assert.deepEqual(
      await readConfig(folder),
      notLoaded(place, "This is no ordinary file.", "put an ordinary file in its place."),
    );
  }
  const toFile = newFolder();
  symlinkSync(join(other, "app.config.json"), join(toFile, "app.config.json"));
  assert.deepEqual(await readConfig(toFile), right);
});
