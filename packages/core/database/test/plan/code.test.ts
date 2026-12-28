// The code beside a migration: which one runs is written down, and nothing else is taken for it.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Field } from "@unpublished/schema";
import { finishMigration, planMigration, readHistory } from "../../src/plan/plan.ts";
import { describeCode } from "../../src/run/by-code/by-code.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { realCollection as collection, realModel as modelOf } from "../fixtures/real-model.ts";

const text = (name: string, personal = false) =>
  ({ ...app(`fld_${name.toLowerCase()}`), name, type: "text", required: false, personal }) as Field;
const customer = (...fields: Field[]) => modelOf(collection(app("col_customer"), "customer", fields));
const old = [text("first"), text("last"), text("diagnosis", true)];
const first = "20261222103000-first";
const second = "20261222103100-names";

const code = (from: string, to = "fullName") => `import { changeRecords } from "@unpublished/sdk";
import type { After, Before } from "./next.types.ts";
export default changeRecords<Before, After>()("customer", { from: ${from}, to: ["${to}"], change: () => ({ ${to}: "" }) });
`;

/** An app whose second migration is planned: it adds `fullName` and `initials`. */
async function planned(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 22, 10, 30) });
  const folder = await mkdtemp(join(tmpdir(), "code-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  assert.ok((await planMigration(folder, customer(...old), {})).ok);
  assert.ok((await finishMigration(folder, { slug: "first" })).ok);
  t.mock.timers.tick(60_000);
  assert.ok((await planMigration(folder, customer(...old, text("fullName"), text("initials")), {})).ok);
  const pathOf = (file: string) => join(folder, "migrations", file);
  return {
    folder,
    write: (file: string, content: string) => writeFileSync(pathOf(file), content),
    read: (file: string) => readFileSync(pathOf(file), "utf8"),
    has: (file: string) => existsSync(pathOf(file)),
    files: () => readdirSync(join(folder, "migrations")).sort(),
    finish: (confirm: Parameters<typeof finishMigration>[1]["confirm"] = []) =>
      finishMigration(folder, { slug: "names", confirm }, describeCode),
  };
}
const problemsOf = (outcome: Awaited<ReturnType<typeof finishMigration | typeof readHistory>>) =>
  outcome.ok ? [] : outcome.problems.map(({ code, where }) => [code, where[0]?.file]);

test("S-088.1 (S) code that was changed runs nowhere before it was finished again, and then it works out the same fields", async (t) => {
  const { folder, write, read, files, finish } = await planned(t);
  write("next.ts", code('["first"]'));
  write("next.types.ts", "// types\n");
  assert.ok((await finish()).ok);
  assert.deepEqual(files(), [`${first}.json`, `${second}.json`, `${second}.ts`, `${second}.types.ts`]);
  assert.match(read(`${second}.ts`), new RegExp(`from "\\./${second}\\.types\\.ts"`, "u"));
  assert.ok((await readHistory(folder)).ok);

  const finished = read(`${second}.ts`);
  write(`${second}.ts`, finished.replaceAll("\n", "\r\n"));
  assert.ok((await readHistory(folder)).ok, "Git on Windows writes other line ends");
  write(`${second}.ts`, finished.replace('["first"]', '["first", "last"]'));
  assert.deepEqual(problemsOf(await readHistory(folder)), [["migration.changed", `migrations/${second}.ts`]]);
  assert.deepEqual(problemsOf(await finish()), []);
  assert.ok((await readHistory(folder)).ok);

  write(`${second}.ts`, finished.replaceAll("fullName", "initials"));
  assert.deepEqual(problemsOf(await finish()), [["migration.invalid_code", `migrations/${second}.ts`]]);
});

test("S-088.1 code that no migration knows is refused, or somebody believes that their records were changed", async (t) => {
  const { folder, write, finish } = await planned(t);
  assert.ok((await finish()).ok);
  write(`${second}.ts`, code('["first"]'));
  write("20261222103100-nams.ts", code('["first"]'));
  assert.deepEqual(problemsOf(await readHistory(folder)), [
    ["migration.changed", "migrations/20261222103100-nams.ts"],
    ["migration.changed", `migrations/${second}.ts`],
  ]);
});

test("S-088.1 (S) what is personal goes into another field only with a yes, and a correction asks again", async (t) => {
  const { write, read, finish } = await planned(t);
  const yes = [{ collection: app("col_customer"), field: app("fld_fullname"), change: "add" }] as const;
  write("next.ts", code('["first", "diagnosis"]'));
  const refused = await finish();
  assert.deepEqual(refused.ok || refused.problems.map((one) => [one.code, one.change]), [
    ["migration.confirm_loss", yes[0]],
  ]);
  write("next.ts", code('["first"]'));
  assert.ok((await finish()).ok);
  write(`${second}.ts`, read(`${second}.ts`).replace('["first"]', '["first", "diagnosis"]'));
  assert.deepEqual(problemsOf(await finish()), [["migration.confirm_loss", `migrations/${second}.ts`]]);
  assert.ok((await finish(yes)).ok);
});

test("S-088.1 finishing goes on where it stopped, and the code is not lost", async (t) => {
  const { folder, write, read, has, finish } = await planned(t);
  write("next.ts", code('["first"]'));
  const plan = read("next.json");
  assert.ok((await finish()).ok);
  // As if it had stopped right after it had written the finished file.
  write("next.json", plan);
  write("next.ts", code('["first"]'));
  await rm(join(folder, "migrations", `${second}.ts`));
  assert.ok((await finish()).ok);
  assert.deepEqual([has("next.ts"), has("next.json"), has(`${second}.ts`)], [false, false, true]);
  assert.ok((await readHistory(folder)).ok);
});
