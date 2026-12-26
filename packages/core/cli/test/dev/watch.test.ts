// Which files begin a start, and when (RFC 55 rules 3 and 11 to 15). What happens then, tests/dev.container.ts shows.
import assert from "node:assert/strict";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { aloneIn } from "../../src/dev/alone.ts";
import { AppFiles } from "../../src/dev/files.ts";
import { Pace, Waiting } from "../../src/dev/pace.ts";
import { type Change, Watch } from "../../src/dev/watch.ts";

const app = ["app.config.json", ".env", "plugins.lock.json", "routes/a.ts", "routes/deep/b.mjs"];
const others = ["notes.txt", "tests/t.ts", "dist/x.js", "node_modules/m/i.js", ".hidden/h.ts", "routes/.a.ts"];

function folderWith(t: TestContext, paths: readonly string[] = []) {
  const folder = mkdtempSync(join(tmpdir(), "dev-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const write = (path: string, text = "1") => {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  };
  for (const path of paths) {
    write(path);
  }
  return { folder, write };
}

test("RFC 55 rules 11 to 14: each change of a file of the app counts, and nothing else does", async (t) => {
  const { folder, write } = folderWith(t, [...app, ...others]);
  const elsewhere = folderWith(t, ["o.ts", "settings.json"]);
  symlinkSync(join(elsewhere.folder, "o.ts"), join(folder, "routes/out.ts"));
  symlinkSync(folder, join(folder, "routes/circle"));
  const files = new AppFiles(folder, join(elsewhere.folder, "settings.json"));
  const settings = [...(await files.look()).keys()].filter((path) => path.endsWith("settings.json"));
  assert.deepEqual([...(await files.look()).keys()].sort(), [...app, ...settings].sort());
  assert.equal(settings.length, 1);

  const watch = new Watch(files, new Pace());
  const over = new AbortController();
  t.after(() => {
    over.abort();
    watch.close();
  });
  let marks = await watch.look();
  const changedBy = async (act: () => void): Promise<Change | undefined> => {
    const change = watch.change(marks, over.signal);
    act();
    const found = await change;
    marks = found?.now ?? marks;
    return found;
  };
  const steps: readonly (readonly [act: () => void, files: readonly string[]])[] = [
    [() => write("routes/a.ts", "2"), ["routes/a.ts"]],
    [() => write(".env", "2"), [".env"]],
    [() => write("routes/new/c.ts"), ["routes/new/c.ts"]],
    [() => rmSync(join(folder, "routes/new/c.ts")), ["routes/new/c.ts"]],
    [() => elsewhere.write("settings.json", "2"), settings],
    // As `git switch` does it. Then nobody is told of what changes inside.
    [
      () => {
        renameSync(join(folder, "routes"), join(elsewhere.folder, "routes"));
        write("routes/a.ts", "3");
      },
      ["routes/a.ts", "routes/deep/b.mjs"],
    ],
    [() => write("routes/a.ts", "4"), ["routes/a.ts"]],
    // Only the last one counts: the others are no change, or no file of the app.
    [
      () => {
        write("routes/a.ts", "4");
        others.map((path) => write(path, "2"));
        write("app.config.json", "2");
      },
      ["app.config.json"],
    ],
  ];
  for (const [act, expected] of steps) {
    assert.deepEqual((await changedBy(act))?.files, expected);
  }
});

test("RFC 55 rule 13: the lines of a log are no reason to look through all files, and a save between them still counts", async (t) => {
  const { folder, write } = folderWith(t, ["routes/a.ts", "routes/app.log"]);
  const files = new AppFiles(folder, undefined);
  let looks = 0;
  const look = files.look.bind(files);
  files.look = () => {
    looks += 1;
    return look();
  };
  const watch = new Watch(files, new Pace());
  const over = new AbortController();
  t.after(() => {
    over.abort();
    watch.close();
  });
  let found: Change | undefined;
  const change = watch.change(await watch.look(), over.signal).then((one) => {
    found = one;
  });
  const lines = async (count: number) => {
    for (let line = 0; line < count && found === undefined; line += 1) {
      appendFileSync(join(folder, "routes/app.log"), "a line\n");
      await pause(5);
    }
  };
  await lines(100);
  assert.ok(looks <= 3, `${looks} looks`);
  write("routes/a.ts", "2");
  await lines(200);
  assert.deepEqual(found?.files, ["routes/a.ts"], "it has to come before the look every 2 seconds");
  await change;
  assert.ok(looks <= 10, `${looks} looks`);
});

/** When a round begins after these changes, in milliseconds. */
function beginning(pace: Pace, ...changes: readonly (readonly [at: number, ...files: string[]])[]): number {
  const waiting = new Waiting(pace);
  for (const [at, ...files] of changes) {
    waiting.changed(files, at);
  }
  return waiting.until;
}

test("RFC 55 rule 14: a round begins after 100 milliseconds of quiet, and after 2 seconds if there is none", () => {
  const pace = new Pace();
  assert.equal(beginning(pace, [0, "a.ts"], [50, "a.ts"], [120, "b.ts"]), 220);
  const always = Array.from({ length: 40 }, (_, count) => [count * 50, "a.ts"] as const);
  assert.equal(beginning(pace, ...always), 2000);
});

test("RFC 55 rule 15: a file that changes in 5 rounds within 10 seconds has to be quiet for 2, until it was quiet for a minute", () => {
  const pace = new Pace();
  assert.deepEqual(
    [1, 2, 3, 4, 5].map((second) => pace.begins(["a.json"], second * 1000)),
    [[], [], [], [], ["a.json"]],
  );
  assert.equal(beginning(pace, [6000, "a.json"], [6100, "a.json"]), 8100);
  assert.deepEqual(pace.begins(["a.json"], 6000), [], "it is named once");
  // The save of a person does not wait for it.
  assert.equal(beginning(pace, [7000, "a.json"], [7010, "b.ts"], [7050, "a.json"], [7090, "a.json"]), 7110);
  assert.equal(beginning(pace, [67_091, "a.json"]), 67_191);
  // Somebody who saves often, but not that often.
  const slow = new Pace();
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6].flatMap((round) => slow.begins(["a.ts"], round * 3000)),
    [],
  );
});

test("RFC 55 rule 3: of two that begin at the same moment, one goes on, and one that was killed is in nobody's way", async (t) => {
  const { folder, write } = folderWith(t);
  for (let round = 0; round < 50; round += 1) {
    write(".run/dev-00000000.sock"); // Nobody listens there, and to find that out takes a while.
    const both = await Promise.all([aloneIn(folder), aloneIn(folder)]);
    const [first = assert.fail(), ...more] = both.filter((one) => one !== undefined);
    assert.equal(more.length, 0, String(round));
    assert.equal(await aloneIn(folder), undefined);
    await first.end();
  }
  assert.deepEqual(readdirSync(join(folder, ".run")), [".gitignore"]);
});

test("what a running app keeps in .run is no change of the app, so it does not start again because of it", async (t) => {
  const { folder, write } = folderWith(t);
  const files = new AppFiles(folder, undefined);
  const before = await files.look();
  write(".run/0a1b2c3d.sock");
  write(".run/state.json");
  assert.deepEqual(await files.look(), before);
  assert.deepEqual(
    [files.isWorthLook(folder, "rename", ".run"), files.folders.includes(join(folder, ".run"))],
    [false, false],
  );
});
