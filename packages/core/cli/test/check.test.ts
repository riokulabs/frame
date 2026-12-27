import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { appWith, filesOf, note, plugin } from "./support/app.ts";
import { checked, runBeside } from "./support/program.ts";

test("S-032.1 says that a right app holds together, what it did not check, and changes no file", async () => {
  const roles = `import { allow, defineRole } from "@unpublished/sdk";
export const writer = defineRole("writer", { grants: [allow("note.add")] });\n`;
  const app = await appWith({ csat: plugin("csat") }, { "access/roles.ts": roles });
  const before = filesOf(app);
  assert.deepEqual(await checked(app), {
    status: 0,
    answer: {
      ok: true,
      result: {
        notRun: [],
        notChecked: ["outside", "database", "migrations"],
        notFollowed: [],
        schedules: [],
        warnings: [],
      },
      problems: [],
    },
  });
  assert.deepEqual(await runBeside(app, ["check"]), {
    status: 0,
    stdout: "The app holds together.\nNot checked: values from outside the app, database, migrations\n",
    stderr: "",
  });
  assert.deepEqual(filesOf(app), before);
});

test("S-032.1 names a mistake of each step that could run, and the steps that could not", async () => {
  const app = await appWith();
  const config = { app: "desk", plugins: [], settings: { core: { databaseEngine: "oracle" } } };
  writeFileSync(join(app, "app.config.json"), JSON.stringify(config));
  writeFileSync(
    join(app, "schema/note.json"),
    JSON.stringify({ ...note, fields: [{ ...note.fields[0], type: "strng" }] }),
  );
  writeFileSync(join(app, "actions/add.ts"), 'import { gone } from "./gone.ts";\nexport const add = gone;\n');
  const { status, answer } = await checked(app);
  assert.equal(status, 1);
  assert.equal(answer.ok, false);
  assert.deepEqual(answer.result.notRun, ["migrations", "tables", "actions", "access"]);
  const problems: { code: string; where: string[]; fix: string }[] = answer.problems;
  assert.deepEqual(
    problems.map(({ code, where }) => [code, ...where]),
    [
      ["schema.invalid_value", "schema/note.json: fields[0].type"],
      ["settings.invalid_value", 'app.config.json: settings["core"]["databaseEngine"]'],
      ["app.load_failed", "actions/add.ts"],
    ],
  );
  assert.ok(problems.every(({ fix }) => fix !== ""));
});
