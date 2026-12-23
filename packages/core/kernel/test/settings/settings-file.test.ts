import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { readSettings } from "../../src/settings/settings.ts";
import { folder, manifests, placesOf, read } from "../support/settings-app.ts";

test("RFC 10 rule 13: a file that is named and cannot be used is one problem", async () => {
  const levels = (count: number) => `${"[".repeat(count)}${"]".repeat(count)}`;
  for (const [content, after, message] of [
    ["marked", ":1:1", "The file is not JSON."],
    ['{\n "mail-a": marked }', ":2:12", "The file is not JSON."],
    [Uint8Array.of(0x22, 0xff, 0x22), "", "The file is not UTF-8."],
    ["[]", "", "The file does not hold an object."],
    ['{"survey":{},"survey":{}}', "", 'The name "survey" stands more than once in the same object.'],
    [`{"a":${levels(20)}}`, "", "Lists and objects lie more than 20 levels inside each other."],
    [`${" ".repeat(1024 * 1024 - 1)}{}`, "", "The file has more than 1 MiB."],
  ] as const) {
    const { outcome, path } = await read({ file: content });
    assert.ok(!outcome.ok);
    const [problem, ...others] = outcome.problems;
    assert.deepEqual(others, []);
    assert.deepEqual(
      { code: problem?.code, plugins: problem?.plugins, message: problem?.message, where: problem?.where },
      { code: "settings.file_not_loaded", plugins: [], message, where: [path + after] },
    );
    assert.match(problem?.fix ?? "", /APP_SETTINGS_FILE/);
  }
  assert.deepEqual(await placesOf({ file: `${" ".repeat(1024 * 1024 - 2)}{}` }), []);
});

test("RFC 10 rule 13: the path of the file is a full one, and leads to a file", async () => {
  const absent = join(folder, "absent\n.json");
  const shown = join(folder, '"absent\\n.json"');
  for (const [path, where, message] of [
    ["settings.json", "settings.json", "This is not a full path."],
    ["./a.json", "./a.json", "This is not a full path."],
    ["", "environment: APP_SETTINGS_FILE", "This is not a full path."],
    [absent, shown, "There is no such file."],
    [folder, folder, "This is a folder."],
  ] as const) {
    const outcome = await readSettings({}, manifests, { APP_SETTINGS_FILE: path });
    assert.ok(!outcome.ok);
    assert.deepEqual(
      outcome.problems.map((problem) => [problem.code, problem.where, problem.message]),
      [["settings.file_not_loaded", [where], message]],
    );
  }
});

test("a file is not read for ever", async () => {
  const outcome = await readSettings({}, manifests, { APP_SETTINGS_FILE: "/dev/zero" });
  assert.ok(!outcome.ok);
  assert.equal(outcome.problems[0]?.message, "The file has more than 1 MiB.");
});
