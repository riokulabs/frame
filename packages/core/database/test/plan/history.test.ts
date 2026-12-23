// RFC 18 rules 1 to 6, 8 and 9: the finished migrations of an app, read from its folder.
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { finishMigration, planMigration, readHistory } from "../../src/plan/plan.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { first, rival, second, third } from "../fixtures/migrations.ts";
import { realCollection as collection, realModel as modelOf } from "../fixtures/real-model.ts";

type Files = Record<string, unknown>;

/** Writes the files, each a text or the content of a JSON file, into the folder of an app. */
async function appWith(t: TestContext, files: Files): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "history-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await mkdir(join(folder, "migrations"));
  for (const [name, content] of Object.entries(files)) {
    const text = typeof content === "string" ? content : JSON.stringify(content);
    await writeFile(join(folder, "migrations", name), text);
  }
  return folder;
}

const wrong = (file: string, message: string, fix = "Bring the file back from Git, or plan and finish again.") => ({
  ...{ code: "migration.invalid_file", message, where: [{ file: `migrations/${file}` }], fix },
});
const refused = (...problems: object[]) => ({ ok: false, problems });

test("rule 4: the order comes from `after`, and not from the names of the files", async (t) => {
  const folder = await appWith(t, {
    "20260101000000-c.json": third,
    "20260202000000-a.json": first,
    "20260303000000-b.json": second,
  });
  assert.deepEqual(await readHistory(folder), {
    ok: true,
    history: {
      finished: [
        { name: "20260202000000-a", migration: first },
        { name: "20260303000000-b", migration: second },
        { name: "20260101000000-c", migration: third },
      ],
    },
  });
});

test("rule 31: a plan of our own is finished and read again, in whatever order the settings stand", async (t) => {
  const text = { ...app("fld_note"), name: "note", type: "string", max: 50, required: false, unique: false } as const;
  const old = collection(app("col_ticket"), "ticket", [text]);
  const next = { ...old, name: "case", plural: "cases", fields: [{ ...text, name: "remark", max: 100, unique: true }] };
  const backwards = <T extends object>(one: T) => Object.fromEntries(Object.entries(one).reverse()) as T;
  const turned = backwards({ ...next, fields: next.fields.map(backwards) });
  for (const [from, to] of [
    [old, next],
    [old, turned],
    [backwards(old), next],
  ] as const) {
    const folder = await appWith(t, {});
    for (const model of [modelOf(from), modelOf(to)]) {
      const planned = await planMigration(folder, model, {});
      assert.ok(planned.ok, JSON.stringify(planned));
      const finished = await finishMigration(folder, { slug: "step" });
      assert.ok(finished.ok, JSON.stringify(finished));
    }
    const read = await readHistory(folder);
    const changes = read.ok ? read.history.finished[1]?.migration.changes : [];
    assert.deepEqual(
      changes?.map(({ change, field, part }) => [change, field?.id, part]),
      [
        ["rename", undefined, undefined],
        ["rule", undefined, "plural"],
        ["limit", "fld_note", "max"],
        ["rename", "fld_note", undefined],
        ["limit", "fld_note", "unique"],
      ],
    );
  }
});

test("rule 2: the unfinished one is read too", async (t) => {
  const { hash: _, ...next } = second;
  const folder = await appWith(t, { "20260202000000-a.json": first, "next.json": next });
  assert.deepEqual(await readHistory(folder), {
    ok: true,
    history: { finished: [{ name: "20260202000000-a", migration: first }], next },
  });
});

test("an app without the folder, and one with an empty folder, have no migrations", async (t) => {
  const none = { ok: true, history: { finished: [] } };
  const folder = await appWith(t, { "README.md": "How we migrate", "next.json.1a2b3c4d.tmp": "{", ".old.json": "{" });
  assert.deepEqual(await readHistory(folder), none);
  await rm(join(folder, "migrations"), { recursive: true });
  assert.deepEqual(await readHistory(folder), none);
});

const again = "Take one of these files away, and plan again.";
test("rule 8: two files with the same `after`", async (t) => {
  const folder = await appWith(t, {
    "20260101000000-one.json": first,
    "20260202000000-two.json": second,
    "20260303000000-three.json": rival,
  });
  assert.deepEqual(
    await readHistory(folder),
    refused({
      code: "migration.wrong_start",
      message: "These migrations start from the same one: 20260202000000-two, 20260303000000-three.",
      where: [{ file: "migrations/20260202000000-two.json" }, { file: "migrations/20260303000000-three.json" }],
      fix: again,
    }),
  );
});

test("rule 8: an `after` that no file has", async (t) => {
  const folder = await appWith(t, { "20260101000000-one.json": first, "20260303000000-three.json": third });
  assert.deepEqual(
    await readHistory(folder),
    refused({
      code: "migration.wrong_start",
      message: "The migration before 20260303000000-three is not there.",
      where: [{ file: "migrations/20260303000000-three.json" }],
      fix: "Bring the missing file back from Git, or take this one away and plan again.",
    }),
  );
});

test("rule 9: one changed letter", async (t) => {
  const model = modelOf(collection(app("col_note"), "nota", []));
  const folder = await appWith(t, { "20260101000000-one.json": { ...first, model } });
  assert.deepEqual(
    await readHistory(folder),
    refused({
      code: "migration.changed",
      message: "This finished migration was changed: its content does not fit its hash.",
      where: [{ file: "migrations/20260101000000-one.json" }],
      fix: "Bring the file back from Git, or plan and finish again.",
    }),
  );
});

const { changes: __, ...withoutChanges } = first;
/** [what is wrong, the text or content of the file, the message] */
const contents: [string, unknown, string][] = [
  ["not JSON", '{\n  "format": 1,,\n}', "Line 2 is not JSON."],
  ["not UTF-8, as Latin-1 writes it", Buffer.from([0x22, 0xe9, 0x22]), "Line 1 is not UTF-8."],
  ["too deep", "[".repeat(41), "Line 1 opens more than 40 levels inside each other."],
  ["a list", [], "The file has to hold an object."],
  ["a name twice", '{ "format": 1, "after": null, "after": null }', "A name stands more than once in the same object."],
  ["without a format", {}, '"format" is missing.'],
  [
    "a format that never was",
    { ...first, format: "1" },
    'The format is "1". This version of the framework reads the format 1.',
  ],
  ["without one of the names", withoutChanges, '"changes" is missing.'],
  ["without a hash", { ...first, hash: undefined }, '"hash" is missing.'],
  ["a name too many", { ...first, "sql\n": "" }, 'No "sql\\n" belongs here.'],
  ["`after` is a number", { ...first, after: 1 }, '"after" has to be a hash or null.'],
  ["`changes` is an object", { ...first, changes: {} }, '"changes" has to be a list.'],
  ["`packages` holds a number", { ...first, packages: { csat: 1 } }, '"packages" has to be an object of texts.'],
  [
    "a number that JSON.parse makes infinite",
    '{ "format": 1, "after": [{ "a": 1e999 }] }',
    "A number in it is too large.",
  ],
  ["`model` is a list", { ...first, model: [] }, '"model" has to be an object.'],
];
for (const [what, content, message] of contents) {
  test(`a file that is no migration: ${what}`, async (t) => {
    const folder = await appWith(t, {});
    const text = typeof content === "string" || Buffer.isBuffer(content) ? content : JSON.stringify(content);
    await writeFile(join(folder, "migrations/20260101000000-one.json"), text);
    assert.deepEqual(await readHistory(folder), refused(wrong("20260101000000-one.json", message)));
  });
}

test("a newer version of the framework wrote it", async (t) => {
  const folder = await appWith(t, { "20260101000000-one.json": { format: 2, steps: [] } });
  const message = "The format is 2. A newer version of the framework wrote this file.";
  assert.deepEqual(
    await readHistory(folder),
    refused(wrong("20260101000000-one.json", message, "Update the framework.")),
  );
});

const repair = "Repair it, or remove it and plan again.";
test("the unfinished one is checked too, and has no hash", async (t) => {
  assert.deepEqual(
    await readHistory(await appWith(t, { "next.json": first })),
    refused(wrong("next.json", 'No "hash" belongs here.', repair)),
  );
  assert.deepEqual(
    await readHistory(await appWith(t, { "next.json": "" })),
    refused(wrong("next.json", "Line 1 is not JSON.", repair)),
  );
});

const rename = 'Name it like "20261222103000-due-dates.json", or move it out of migrations.';
test("rule 1: names that no migration has, all of them at once", async (t) => {
  const long = `20260101000000-${"a".repeat(41)}.json`;
  const files = {
    "2026-one.json": first,
    "20260101000000-One.json": first,
    [long]: first,
    "20260101000000-.json": first,
    "20260101000000-one.JSON": first,
  };
  const folder = await appWith(t, { ...files, "\u202e.json": first, [`20260101000000-${"a".repeat(40)}.json`]: first });
  const names = [
    "2026-one.json",
    "20260101000000-.json",
    "20260101000000-One.json",
    long,
    "20260101000000-one.JSON",
    '"\\u202e.json"',
  ];
  assert.deepEqual(
    await readHistory(folder),
    refused(...names.map((name) => wrong(name, "No migration has a name like this.", rename))),
  );
});

test("what cannot be read is never taken for no migrations", async (t) => {
  const folder = await appWith(t, { "next.json": first });
  const cannot = (file: string, code: string) => ({
    ...{ code: "migration.invalid_file", message: `This cannot be read (${code}).`, where: [{ file }] },
    fix: "Repair it, or allow reading it.",
  });
  await symlink("nowhere.json", join(folder, "migrations/20260101000000-one.json"));
  await rm(join(folder, "migrations/next.json"));
  await mkdir(join(folder, "migrations/next.json"));
  const noFile = (file: string) => wrong(file, "This is no ordinary file.", "Put an ordinary file in its place.");
  assert.deepEqual(await readHistory(folder), refused(noFile("20260101000000-one.json"), noFile("next.json")));

  await rm(join(folder, "migrations"), { recursive: true });
  await symlink(tmpdir(), join(folder, "migrations")); // Names from elsewhere would be shown.
  const { where: _, ...noFolder } = wrong("", "This is no ordinary folder.", "Put a folder in its place.");
  assert.deepEqual(await readHistory(folder), refused({ ...noFolder, where: [{ file: "migrations" }] }));
  assert.deepEqual(await readHistory(join(folder, "elsewhere")), refused(cannot(".", "ENOENT")));
});

test("a file or folder without the right to read it", { skip: process.getuid?.() === 0 }, async (t) => {
  const folder = await appWith(t, { "20260101000000-one.json": first });
  const cannot = (file: string) => ({
    ...{ code: "migration.invalid_file", message: "This cannot be read (EACCES).", where: [{ file }] },
    fix: "Repair it, or allow reading it.",
  });
  await chmod(join(folder, "migrations/20260101000000-one.json"), 0);
  assert.deepEqual(await readHistory(folder), refused(cannot("migrations/20260101000000-one.json")));
  await chmod(join(folder, "migrations"), 0);
  const outcome = await readHistory(folder);
  await chmod(join(folder, "migrations"), 0o700); // Otherwise it could not be removed.
  assert.deepEqual(outcome, refused(cannot("migrations")));
});
