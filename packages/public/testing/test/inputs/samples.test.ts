// The file with the samples of an author (RFC 33 rules 21 and 23, S-053.2).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { TestWorkspace } from "@unpublished/testing";
import { readSamples } from "../../src/inputs/samples.ts";
import { action } from "../support/catalog.ts";

const folder = mkdtempSync(join(tmpdir(), "samples-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const catalog = [action("overdue.remind", {}), action("rental.create", {})];
async function read(files: Readonly<Record<string, string>>) {
  const tests = mkdtempSync(join(folder, "tests-"));
  for (const [file, content] of Object.entries({ "package.json": '{"type":"module"}', ...files })) {
    writeFileSync(join(tests, file), content);
  }
  const { samples, problems } = await readSamples(tests, catalog);
  return { samples, names: [...samples.keys()], problems };
}
const sample = "async () => ({ input: 1 })";

test("RFC 33 rule 21: the samples are the default export of samples.ts or samples.js, and none is no problem", async () => {
  for (const file of ["samples.ts", "samples.js"]) {
    const { samples, problems } = await read({ [file]: `export default { "overdue.remind": ${sample} };` });
    assert.deepEqual(problems, []);
    const given = await samples.get("overdue.remind")?.({} as TestWorkspace);
    assert.deepEqual(given, { input: 1 });
  }
  assert.deepEqual(await read({}), { samples: new Map(), names: [], problems: [] });
});

test("RFC 33 rule 23: a name that no action has, or a value that is no function, is a problem, and the others stay", async () => {
  const { names, problems } = await read({
    "samples.ts": `export default {
      "overdue.Remind": ${sample}, "other": ${sample}, "overdue.remind": ${sample}, "rental.create": { input: 1 } };`,
  });
  assert.deepEqual(names, ["overdue.remind"]);
  assert.deepEqual(
    problems.map(({ code, file, name, says, fix }) => [code, file, name, says, fix]),
    [
      [
        ...["test.invalid_samples", "samples.ts", "overdue.Remind", 'No action has the name "overdue.Remind".'],
        'write "overdue.remind", or take it out.',
      ],
      [
        ...["test.invalid_samples", "samples.ts", "other", 'No action has the name "other".'],
        "write the name of an action of this app, or take it out.",
      ],
      [
        ...["test.invalid_samples", "samples.ts", "rental.create", 'The sample for "rental.create" is no function.'],
        "write a function that gives the input, such as async (workspace) => ({ input: {} }).",
      ],
    ],
  );
});

test("RFC 33 rule 23: a file without samples as its default export, or one that cannot be loaded, is a problem", async () => {
  for (const content of [
    "export const samples = {};",
    "export default 5;",
    "export default [];",
    "export {};",
    "throw 1;",
  ]) {
    const { names, problems } = await read({ "samples.ts": content });
    assert.deepEqual([names, problems.map(({ code }) => code)], [[], ["test.invalid_samples"]], content);
  }
});
