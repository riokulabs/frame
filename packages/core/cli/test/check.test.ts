import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { action, appWith, filesOf, note, plugin } from "./support/app.ts";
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

test("an action that no role allows is a warning, and the app still holds together", async () => {
  const app = await appWith();
  const unused = {
    code: "access.unused_action",
    message: "No role allows these actions, so nobody can use them: note.add.",
    where: ["actions/add.ts"],
    fix: 'give a role a grant for each, such as allow("note.add"), or remove it.',
  };
  const { status, answer } = await checked(app);
  assert.deepEqual([status, answer.ok, answer.result.warnings], [0, true, [unused]]);
  assert.deepEqual(await runBeside(app, ["check"]), {
    status: 0,
    stdout: `The app holds together.
Not checked: values from outside the app, database, migrations
warning access.unused_action
  ${unused.message}
  Where: actions/add.ts
  Fix: ${unused.fix}
`,
    stderr: "",
  });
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

test("S-032.1 finds a mistake in an action", async () => {
  assert.deepEqual(await checked(await appWith({}, { "actions/add.ts": action("nota") })), {
    status: 1,
    answer: {
      ok: false,
      result: { notRun: ["access"], notChecked: ["outside", "database"], notFollowed: [], schedules: [], warnings: [] },
      problems: [
        {
          code: "action.unknown_write",
          where: ["actions/add.ts: note.add: writes[0]"],
          message: "note.add says that it writes nota, which does not exist.",
          fix: "write one of these: note.",
        },
      ],
    },
  });
});

test("an app without a lock file: the repair names the command", async () => {
  const app = await appWith();
  rmSync(join(app, "plugins.lock.json"));
  const { status, answer } = await checked(app);
  assert.deepEqual([status, answer.problems.length, answer.problems[0].code], [1, 1, "app.lock_missing"]);
  assert.match(answer.problems[0].fix, /"fw-dev resolve"/u);
});

test("a secret that comes from outside is no problem, and the answer says that nobody looked for it", async () => {
  const core = { databaseEngine: "postgres", databasePassword: "env:DB_PASSWORD" };
  const app = await appWith({}, { "app.config.json": { app: "desk", plugins: [], settings: { core } } });
  const { status, answer } = await checked(app);
  assert.equal(status, 0);
  assert.deepEqual(answer.result.notFollowed, ['settings["core"]["databasePassword"]']);
  assert.match(
    (await runBeside(app, ["check"])).stdout,
    /^Secrets that nobody looked for: settings\["core"\]\["databasePassword"\]$/mu,
  );
});

test("work at fixed times is shown with its next three times, in its zone", async () => {
  const work = `import { allow, defineRole, every } from "@unpublished/sdk";
export const robot = defineRole("robot", { grants: [allow("note.add")] });
export const sweep = every("day at 08:30", "note.sweep", { runsAs: "robot", zone: "Asia/Tokyo", run() {} });\n`;
  const app = await appWith({}, { "features/sweep.ts": work });
  const { answer } = await checked(app);
  const [sweep] = answer.result.schedules;
  assert.deepEqual(
    [sweep.name, sweep.zone, sweep.next.length],
    ["note.sweep", "Asia/Tokyo", 3],
    JSON.stringify(answer),
  );
  const days = sweep.next.map((text: string) => Date.parse(`${text.replace(" ", "T")}:00+09:00`));
  assert.deepEqual([days[1] - days[0], days[2] - days[1]], [86_400_000, 86_400_000]);
  assert.ok(sweep.next.every((text: string) => text.endsWith(" 08:30")) && days[2] > Date.now());
  assert.match((await runBeside(app, ["check"])).stdout, /^note\.sweep runs next at .* 08:30 \(Asia\/Tokyo\)$/mu);
});

test("RFC 26 rule 49: the help says that it runs code", async () => {
  assert.match((await runBeside("/", ["check", "--help"])).stdout, /It runs the code of the app and its plugins/u);
});
