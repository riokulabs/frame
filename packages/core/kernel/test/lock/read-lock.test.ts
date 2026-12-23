import assert from "node:assert/strict";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readLock } from "../../src/lock/read-lock.ts";
import { makePipe, newFolder } from "../support/plugin-folders.ts";

const nameOfFile = "plugins.lock.json";
/** What reading gives for a file with this content, and its path. */
async function read(content: string | Uint8Array) {
  const path = join(newFolder(), nameOfFile);
  writeFileSync(path, content);
  return { outcome: await readLock(path), path };
}
const invalid = (message: string, ...where: string[]) => ({
  found: "invalid",
  isNewer: false,
  problem: {
    ...{ code: "app.lock_invalid", plugins: [], differences: [] },
    ...{ message, where, fix: "lock the app again." },
  },
});
const newer = {
  found: "invalid",
  isNewer: true,
  problem: {
    ...{ code: "app.lock_invalid", plugins: [], differences: [] },
    message: "This version of the framework is too old for the lock file.",
    where: [`${nameOfFile}: format`],
    fix: "use a newer framework.",
  },
};

const notify = { provider: "mail-a", version: "1.2.0", chosen: true };
const survey = { version: "2.0.0", manifest: { format: 1, key: "survey", more: [{ version: 5 }] } };
const good = { format: 1, capabilities: { "comm.notify": notify }, plugins: { survey } };

test("S-013.3 reads what a lock file holds", async () => {
  for (const lock of [
    good,
    { format: 1, capabilities: {}, plugins: {} },
    // A package whose version could not be read (rule 5).
    { ...good, plugins: { survey: { ...survey, version: null } } },
  ]) {
    assert.deepEqual((await read(JSON.stringify(lock))).outcome, { found: "read", lock });
  }
  assert.deepEqual(await readLock(join(newFolder(), nameOfFile)), { found: "missing" });
});

test("S-013.3 refuses a file that is not JSON, with its reason", async () => {
  const merging = `{
  "format": 1,
<<<<<<< ours
  "capabilities": {},
=======
  "capabilities": { "a": 1 },
>>>>>>> theirs
  "plugins": {}
}`;
  // Four are open before the lists.
  const deep = (lists: number) =>
    `{ "format": 1, "capabilities": {}, "plugins": { "a": { "version": null, "manifest": { "x":\n` +
    `${"[".repeat(lists)}${"]".repeat(lists)} } } } }`;
  const cases: [content: string | Uint8Array, message: string, after: string][] = [
    [Uint8Array.of(0x7b, 0xff), "The file is not UTF-8.", ""],
    ["", "The file is not JSON.", ":1:1"],
    [merging, "The file is not JSON.", ":3:1"],
    [deep(20), "Lists and objects lie more than 23 levels inside each other.", ":2:20"],
    ["[]", "The file has to hold an object.", ""],
    ["null", "The file has to hold an object.", ""],
  ];
  for (const [content, message, after] of cases) {
    const { outcome, path } = await read(content);
    assert.deepEqual(outcome, invalid(message, path + after));
  }
  assert.equal((await read(deep(19))).outcome.found, "read");
});

test("S-013.3 refuses what is no file or cannot be opened, without waiting", { timeout: 30_000 }, async () => {
  const cases: [make: (path: string) => void, message: string][] = [
    [(path) => mkdirSync(path), "This is no ordinary file."],
    [makePipe, "This is no ordinary file."],
    // Something stands there, so the app is not one without a lock file.
    [(path) => symlinkSync("nothing", path), "The file cannot be opened (ENOENT)."],
    [
      (path) => {
        writeFileSync(path, JSON.stringify(good));
        chmodSync(path, 0);
      },
      "The file cannot be opened (EACCES).",
    ],
  ];
  for (const [make, message] of cases) {
    const path = join(newFolder(), nameOfFile);
    make(path);
    assert.deepEqual(await readLock(path), invalid(message, path));
  }
});

const twice = (...places: string[]) =>
  invalid("A name stands more than once in the same object.", ...places.map((place) => `${nameOfFile}: ${place}`));

test("S-013.3 names each place where a name stands twice, once, in the order of the second one", async () => {
  const text = `{
    "format": 1,
    "capabilities": {
      "comm.notify": { "provider": "mail-a", "version": "1.2.0", "chosen": true, "provider": "mail-b", "provider": "c" },
      "comm.notify": {}
    },
    "plugins": { "survey": { "version": "2.0.0", "manifest": { "key": "a", "uses": [{ "b": 1, "b": 2 }], "key": "b" } } }
  }`;
  assert.deepEqual(
    (await read(text)).outcome,
    twice(
      'capabilities["comm.notify"]["provider"]',
      'capabilities["comm.notify"]',
      'plugins["survey"]["manifest"]["uses"][0]["b"]',
      'plugins["survey"]["manifest"]["key"]',
    ),
  );
});

test("S-013.3 of two things that are wrong, the first of rule 27 counts", async () => {
  const cases: [content: string, expected: object][] = [
    // Whoever is told to lock again throws away what the newer framework wrote.
    ['{ "format": 2, "parts": [] }', newer],
    ['{ "format": 2, "a": 1, "a": 2 }', newer],
    ['{ "format": 2, "a": { "format": 1, "format": 1 } }', newer],
    ['{ "format": 2, "format": 2 }', twice("format")],
    ['{ "format": 1, "format": 3 }', twice("format")],
    ['{ "a": 1, "a": 2 }', twice("a")],
  ];
  for (const [content, expected] of cases) {
    assert.deepEqual((await read(content)).outcome, expected, content);
  }
  // Not JSON comes before the format.
  const { outcome, path } = await read('{ "format": 2, }');
  assert.deepEqual(outcome, invalid("The file is not JSON.", `${path}:1:16`));
});

test("S-013.3 names the first place where the file has another form", async () => {
  const { version: _, ...withoutVersion } = notify;
  const { manifest: __, ...withoutManifest } = survey;
  const withNotify = (value: unknown) => ({ ...good, capabilities: { "comm.notify": value } });
  const withSurvey = (value: unknown) => ({ ...good, plugins: { survey: value } });
  const [capability, plugin] = ['capabilities["comm.notify"]', 'plugins["survey"]'];
  const [text, object] = ["A text belongs here.", "An object belongs here."];
  const cases: [content: unknown, place: string, message: string][] = [
    [{}, "format", '"format" is missing.'],
    [{ format: 1, capabilities: {} }, "plugins", '"plugins" is missing.'],
    ...[0, -2, 1.5, "2", null, [2]].map((format): [unknown, string, string] => [
      { ...good, format },
      "format",
      "The number 1 belongs here.",
    ]),
    [{ ...good, more: 1 }, "more", '"more" is no name that belongs here.'],
    [{ ...good, "a\nFix: b": 1 }, '"a\\nFix: b"', '"a\\nFix: b" is no name that belongs here.'],
    [{ ...good, capabilities: [] }, "capabilities", object],
    [{ ...good, plugins: null }, "plugins", object],
    [withNotify("mail-a"), capability, object],
    [withNotify({ ...notify, provider: 1 }), `${capability}["provider"]`, text],
    [withNotify({ ...notify, version: null }), `${capability}["version"]`, text],
    [withNotify({ ...notify, chosen: "yes" }), `${capability}["chosen"]`, "true or false belongs here."],
    [withNotify(withoutVersion), `${capability}["version"]`, '"version" is missing.'],
    [withNotify({ ...notify, by: 1 }), `${capability}["by"]`, '"by" is no name that belongs here.'],
    [withSurvey([]), plugin, object],
    [withSurvey({ ...survey, version: 2 }), `${plugin}["version"]`, "A text or null belongs here."],
    [withSurvey({ ...survey, manifest: [] }), `${plugin}["manifest"]`, object],
    [withSurvey(withoutManifest), `${plugin}["manifest"]`, '"manifest" is missing.'],
    [
      withSurvey({ ...survey, constructor: 1 }),
      `${plugin}["constructor"]`,
      '"constructor" is no name that belongs here.',
    ],
  ];
  for (const [content, place, message] of cases) {
    const json = JSON.stringify(content);
    assert.deepEqual((await read(json)).outcome, invalid(message, `${nameOfFile}: ${place}`), json);
  }
  // As they stand in the text: an object would put 10 first. What is absent comes before what is inside.
  const late = '{ "format": 1, "capabilities": { "b": { "provider": 5 }, "10": 5 }, "plugins": 5 }';
  assert.deepEqual(
    (await read(late)).outcome,
    invalid('"version" is missing.', `${nameOfFile}: capabilities["b"]["version"]`),
  );
});

test("RFC 15 rule 30: no problem shows a value from the file", async () => {
  const marker = "K7Q";
  for (const content of [
    `"${marker}"`,
    `{ "format": 1, "a": ${marker} }`,
    `{ "format": 2, "a": "${marker}" }`,
    `{ "format": 1, "a": "${marker}", "a": "${marker}" }`,
    `{ "format": "${marker}", "capabilities": {}, "plugins": {} }`,
    `{ "format": 1, "capabilities": "${marker}", "plugins": {} }`,
    `{ "format": 1, "capabilities": {}, "plugins": {}, "a": "${marker}" }`,
    `{ "format": 1, "capabilities": { "a": { "provider": "${marker}" } }, "plugins": {} }`,
    `{ "format": 1, "capabilities": {}, "plugins": { "a": { "version": ["${marker}"], "manifest": {} } } }`,
  ]) {
    const { outcome } = await read(content);
    assert.equal(outcome.found, "invalid");
    assert.doesNotMatch(JSON.stringify(outcome), /K7Q/);
  }
});
