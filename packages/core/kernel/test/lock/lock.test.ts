import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { lockApp } from "../../src/lock/lock.ts";
import { makePipe, newFolder, writeFiles } from "../support/plugin-folders.ts";

/** The text of its `package.json` and of its manifest. */
type Installed = [packageJson: string, manifest: string];
const plugin = (version: string, key: string, more: object = {}): Installed => [
  JSON.stringify({ type: "module", version }),
  JSON.stringify({ module: "./index.js", key, format: 1, ...more }),
];
const nameOfFile = "plugins.lock.json";
const lockOf = (app: string) => readFileSync(join(app, nameOfFile), "utf8");

/** An app in a new folder. Each plugin writes the file `ran` when its code runs. */
function appWith(plugins: Record<string, Installed>, config: object = {}, folder = "app"): string {
  const app = newFolder(folder);
  writeFiles(app, { "app.config.json": JSON.stringify({ app: "helpdesk", plugins: Object.keys(plugins), ...config }) });
  for (const [name, [packageJson, manifest]] of Object.entries(plugins)) {
    writeFiles(join(app, "node_modules", name), {
      "package.json": packageJson,
      "plugin.manifest.json": manifest,
      "index.js": 'import { writeFileSync } from "node:fs"; writeFileSync(new URL("ran", import.meta.url), "");',
    });
  }
  return app;
}
const ranIn = (app: string) =>
  readdirSync(join(app, "node_modules")).filter((name) => existsSync(join(app, "node_modules", name, "ran")));

async function locked(app: string): Promise<string> {
  assert.deepEqual(await lockApp(app), { ok: true, written: true });
  return lockOf(app);
}

const mail = { provides: { "comm.notify": "1.2.0" } };
const survey = { requires: { "files.store": "^1.0", "comm.notify": "^1.0" } };
const helpdesk: Record<string, Installed> = {
  survey: plugin("2.0.0", "survey", survey),
  "mail-a": plugin("1.4.1", "mail-a", mail),
  files: plugin("0.3.0", "files", { provides: { "files.store": "1.0.0" } }),
  "mail-b": plugin("3.0.0", "mail-b", mail),
};
const providers = { "comm.notify": "mail-a" };
const helpdeskLock = `{
  "format": 1,
  "capabilities": {
    "comm.notify": {
      "provider": "mail-a",
      "version": "1.2.0",
      "chosen": true
    },
    "files.store": {
      "provider": "files",
      "version": "1.0.0",
      "chosen": false
    }
  },
  "plugins": {
    "files": {
      "version": "0.3.0",
      "manifest": {
        "format": 1,
        "key": "files",
        "module": "./index.js",
        "provides": {
          "files.store": "1.0.0"
        }
      }
    },
    "mail-a": {
      "version": "1.4.1",
      "manifest": {
        "format": 1,
        "key": "mail-a",
        "module": "./index.js",
        "provides": {
          "comm.notify": "1.2.0"
        }
      }
    },
    "mail-b": {
      "version": "3.0.0",
      "manifest": {
        "format": 1,
        "key": "mail-b",
        "module": "./index.js",
        "provides": {
          "comm.notify": "1.2.0"
        }
      }
    },
    "survey": {
      "version": "2.0.0",
      "manifest": {
        "format": 1,
        "key": "survey",
        "module": "./index.js",
        "requires": {
          "comm.notify": "^1.0",
          "files.store": "^1.0"
        }
      }
    }
  }
}
`;

test("S-013.1 the lock file has each capability and each plugin, wherever the app is and however it lists them", async () => {
  const app = appWith(helpdesk, { providers });
  assert.equal(await locked(app), helpdeskLock);
  assert.deepEqual(readdirSync(app).sort(), ["app.config.json", "node_modules", nameOfFile]);
  assert.deepEqual(ranIn(app), []); // Rule 14.
  const other = appWith(helpdesk, { providers, plugins: Object.keys(helpdesk).reverse() });
  assert.equal(await locked(other), helpdeskLock);
});

test("S-013.1 no name, text or number of a manifest is lost or hides a line", async () => {
  const deep = `${"[".repeat(18)}${"]".repeat(18)}`; // With the manifest and the object around it, 20 levels.
  const more = String.raw`{ "b\n\u202e": "é\t\"\\/\u007f", "__proto__": [], "9": 1e400, "10": [-1e400, {}, 1e21, 0.10, true, null], "deep": ${deep} }`;
  const app = appWith({ odd: ["{}", `{ "more": ${more}, "module": "./index.js", "key": "odd", "format": 1 }`] });
  const text = await locked(app);
  const start = String.raw`{
  "format": 1,
  "capabilities": {},
  "plugins": {
    "odd": {
      "version": null,
      "manifest": {
        "format": 1,
        "key": "odd",
        "module": "./index.js",
        "more": {
          "10": [
            -1e999,
            {},
            1e+21,
            0.1,
            true,
            null
          ],
          "9": 1e999,
          "__proto__": [],
          "b\u000a\u202e": "\u00e9\u0009\"\\/\u007f",
          "deep": [
            [
`;
  assert.equal(text.slice(0, start.length), start);
  assert.deepEqual(JSON.parse(text).plugins.odd.manifest.more, JSON.parse(more));
});

test("S-013.1 a package without a version that can be read has none", async () => {
  const texts = [
    "{}",
    "{ version: 1 }",
    '{ "version": 5 }',
    "null",
    '["version"]',
    '{ "__proto__": { "version": "1" } }',
  ];
  const plugins = texts.map((text, index): [string, Installed] => [`p${index}`, [text, plugin("", `p${index}`)[1]]]);
  const app = appWith(Object.fromEntries(plugins));
  await locked(app);
  const lock: { plugins: Record<string, { version: unknown }> } = JSON.parse(lockOf(app));
  assert.deepEqual(
    Object.values(lock.plugins).map(({ version }) => version),
    texts.map(() => null),
  );
});

test("S-013.2 a file that says the same is left alone, also with other line ends", async () => {
  const app = appWith(helpdesk, { providers });
  await locked(app);
  for (const text of [helpdeskLock, helpdeskLock.replaceAll("\n", "\r\n")]) {
    writeFileSync(join(app, nameOfFile), text);
    const { ino } = statSync(join(app, nameOfFile));
    assert.deepEqual(await lockApp(app), { ok: true, written: false });
    assert.equal(statSync(join(app, nameOfFile)).ino, ino);
    assert.equal(lockOf(app), text);
  }
  writeFileSync(join(app, nameOfFile), helpdeskLock.replace("1.4.1", "1.4.0"));
  assert.equal(await locked(app), helpdeskLock);
});

test("S-013.1 Git merges a change to the last line of a plugin with one to the first line of the next", async () => {
  const last = { zone: "a" };
  const lockWith = (first: Installed, second: Installed) => locked(appWith({ first, second }));
  const [first, second] = [plugin("1.0.0", "first", last), plugin("1.0.0", "second")];
  const [newFirst, newSecond] = [plugin("1.0.0", "first", { zone: "b" }), plugin("1.1.0", "second")];
  const folder = newFolder();
  writeFiles(folder, {
    ours: await lockWith(newFirst, second),
    base: await lockWith(first, second),
    theirs: await lockWith(first, newSecond),
  });
  const files = ["ours", "base", "theirs"].map((name) => join(folder, name));
  const merged = execFileSync("git", ["merge-file", "--stdout", ...files], { encoding: "utf8" });
  assert.equal(merged, await lockWith(newFirst, newSecond));
});

test("S-013.2 an app with a problem is not locked", async () => {
  const good = plugin("1.0.0", "good");
  const cases: [app: string, code: string][] = [
    [appWith({ good }, { plugin: [] }), "app.invalid_config"],
    [appWith({ good, survey: plugin("1.0.0", "survey", survey) }), "plugin.missing_capability"],
    [appWith({ good, bad: plugin("1.0.0", "Bad") }), "plugin.invalid_manifest"],
  ];
  for (const [app, code] of cases) {
    writeFileSync(join(app, nameOfFile), "old");
    const outcome = await lockApp(app);
    assert.equal(outcome.ok ? undefined : outcome.problems[0]?.code, code);
    assert.equal(lockOf(app), "old");
    assert.deepEqual(readdirSync(app).sort(), ["app.config.json", "node_modules", nameOfFile]);
    assert.deepEqual(ranIn(app), []);
  }
});

test("S-013.2 a file that a newer framework wrote is never overwritten", async () => {
  const app = appWith(helpdesk, { providers });
  const newer = '{ "format": 2, "parts": [{ "capability": "comm.notify", "by": ["mail-a"] }] }';
  writeFileSync(join(app, nameOfFile), newer);
  assert.deepEqual(await lockApp(app), {
    ok: false,
    problems: [
      {
        ...{ code: "app.lock_invalid", plugins: [], differences: [] },
        message: "This version of the framework is too old for the lock file.",
        where: ["plugins.lock.json: format"],
        fix: "use a newer framework.",
      },
    ],
  });
  assert.equal(lockOf(app), newer);
  assert.deepEqual(readdirSync(app).sort(), ["app.config.json", "node_modules", nameOfFile]);
});

test("S-013.2 when the file cannot be written, the old one stays and no other is left", async () => {
  const problem = (where: string, message: string) => ({
    ok: false,
    problems: [
      {
        code: "app.lock_not_written",
        plugins: [],
        differences: [],
        message,
        where: [where],
        fix: "make the folder writable, or free some space.",
      },
    ],
  });
  const closed = appWith(helpdesk, { providers });
  writeFileSync(join(closed, nameOfFile), "old");
  chmodSync(closed, 0o555);
  const outcome = await lockApp(closed);
  chmodSync(closed, 0o755); // Otherwise it could not be deleted at the end.
  assert.deepEqual(
    outcome,
    problem(join(closed, nameOfFile), "The lock file was not written: EACCES: permission denied."),
  );
  assert.equal(lockOf(closed), "old");

  // A folder has the name of the file: the new file is written, and then cannot take that name.
  const taken = appWith(helpdesk, { providers }, "a\nb");
  mkdirSync(join(taken, nameOfFile));
  assert.deepEqual(
    await lockApp(taken),
    problem(
      join(taken, `../"a\\nb"/${nameOfFile}`),
      "The lock file was not written: EISDIR: illegal operation on a directory.",
    ),
  );
  for (const app of [closed, taken]) {
    assert.deepEqual(readdirSync(app).sort(), ["app.config.json", "node_modules", nameOfFile]);
  }
});

test("RFC 15 rule 17: a pipe with the name of the file is not read, which would never end", {
  timeout: 5000,
}, async () => {
  const app = appWith(helpdesk, { providers });
  makePipe(join(app, nameOfFile));
  assert.equal(await locked(app), helpdeskLock);
});
