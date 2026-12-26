import "../scripts/check/containers/in-container.ts";
// A mistake in a file of the app: what `dev` says, and who answers meanwhile (RFC 55 rules 21 and 23).
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Dev } from "./support/dev.ts";

test("S-090.2: a file with a mistake is named, and the old app answers until it is right", {
  timeout: 55_000,
}, async (t) => {
  const dev = await Dev.started(t);
  await dev.runs();
  const asBefore = /The app answers as before\./u;
  const isAgain = /running again/u;
  // Each in a file of its own: one that changes in 5 rounds within 10 seconds is slowed.
  for (const [path, wrong, says] of [
    ["routes/broken.ts", "export const broken = ;", /app\.load_failed\n[\s\S]*routes\/broken\.ts[\s\S]*Fix: /u],
    ["routes/throws.ts", 'throw new Error("not today");', /not today\n[\s\S]*routes\/throws\.ts/u],
    ["routes/ends.ts", "process.exit(0);", /ended the process[\s\S]*routes\/ends\.ts/u],
    ["schema/ticket.json", '{ "format": 1, "fields": [] }', /schema\/ticket\.json[\s\S]*Fix: /u],
    ["app.config.json", "{ no json", /app\.config\.json[\s\S]*Fix: /u],
    [".env", "APP__CORE__ENVIRONMENT=development\nAPP__CORE__PORT=none\n", /APP__CORE__PORT[\s\S]*Fix: /u],
  ] as const) {
    assert.match(await dev.saves(path, wrong, asBefore), says);
    assert.equal(await dev.get(), "one", path);
    const from = dev.text.length;
    dev.writeRight(path);
    await dev.until(isAgain, from);
  }

  // A file that another one imports is gone.
  const word = "shared/word.ts";
  const from = dev.text.length;
  rmSync(join(dev.folder, word));
  await dev.until(asBefore, from);
  assert.match(dev.text.slice(from), /word\.ts/u);
  assert.equal(await dev.get(), "one");
  await dev.saves(word, 'export const word = " more";\n');
  assert.equal(await dev.get(), "one more");

  // Code that never ends says nothing. The next change takes its place.
  await dev.so("the old app has gone", () => dev.living().length === 1);
  dev.write("routes/hangs.ts", 'console.log("app=" + process.pid + "."); for (;;) {}');
  await dev.so("the next one hangs", () => dev.living().length === 2);
  assert.equal(await dev.get(), "one more");
  const after = dev.text.length;
  dev.writeRight("routes/hangs.ts");
  await dev.until(isAgain, after);
  assert.equal(await dev.get(), "one more");
});
