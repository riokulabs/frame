import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { appWith, example, migrated, noServer, stopWhenItWaits } from "../support/example-app.ts";

const script = `${stopWhenItWaits} import { runApp } from "@unpublished/runtime"; await runApp(process.argv[1]);`;

/** An app with a plugin that would say that it was started. There is no server, so the app only waits. */
const appOf = (files: Readonly<Record<string, unknown>>) =>
  appWith({
    ...example,
    "app.config.json": { app: "helpdesk", plugins: ["survey"] },
    "package.json": { type: "module" },
    "node_modules/survey/package.json": { type: "module" },
    "node_modules/survey/plugin.manifest.json": { format: 1, key: "survey", module: "./index.js" },
    "node_modules/survey/index.js":
      'export default { key: "survey", start() { console.log("started"); throw new Error("enough"); } };',
    ...files,
  });

async function run(app: string) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ["--input-type=module", "--eval", script, await migrated(app)],
    {
      env: { ...process.env, ...noServer },
      ...{ cwd: import.meta.dirname, encoding: "utf8", timeout: 10_000 }, // From here, the name of the package is found.
    },
  );
  return { status, stdout, stderr };
}

test("RFC 20 rule 35: mistakes in a schema file and in an action's file are reported, and nothing is started", async () => {
  const { status, stdout, stderr } = await run(
    await appOf({ "schema/broken.json": "{ broken", "actions/escalate.ts": 'throw new Error("no luck");' }),
  );
  assert.deepEqual([status, stdout], [1, ""]);
  assert.match(
    stderr,
    /^error schema\.invalid_json\n[^\n]+\n {2}Where: schema\/broken\.json\n[^\n]+\nerror app\.load_failed\n[^\n]+no luck\n {2}Where: actions\/escalate\.ts, \S+\n[^\n]+\n$/u,
  );
});

test("RFC 20 rule 35: an action that does not fit the model is reported, and nothing is started", async () => {
  const action = `export default {
    kind: "action", name: "ticket.escalate", summary: "Does it.", input: {}, output: {}, risk: "low", writes: ["ticket.status"], run() {},
  };`;
  const { status, stdout, stderr } = await run(await appOf({ "actions/escalate.ts": action }));
  assert.deepEqual([status, stdout], [1, ""]);
  assert.equal(
    stderr,
    `error action.forbidden_write
  ticket.escalate says that it writes ticket.status, a state, which only a transition changes.
  Where: actions/escalate.ts: ticket.escalate: writes[0]
  Fix: call its transition.
`,
  );
});

test("RFC 20 rules 29 and 30: an app that passes a check with nothing from outside still needs all of it to start", async () => {
  const app = await appOf({});
  assert.equal((await prepareApp(app, {}, { outside: false })).ok, true);
  const { status, stdout, stderr } = spawnSync(process.execPath, ["--input-type=module", "--eval", script, app], {
    env: { ...process.env, APP__CORE__ENVIRONMENT: "development" },
    ...{ cwd: import.meta.dirname, encoding: "utf8", timeout: 10_000 },
  });
  assert.deepEqual([status, stdout], [1, ""]);
  assert.deepEqual(stderr.match(/^error \S+$/gmu), [
    "error migration.missing",
    ...Array(4).fill("error settings.missing"),
  ]);
});

test("RFC 20 rule 9: a warning of merging is not printed, and the start goes on to the database", async () => {
  const { status, stdout, stderr } = await run(await appOf({}));
  assert.deepEqual([status, stdout], [0, ""]);
  assert.match(stderr, /^waiting database\.unavailable\n(?: {2}[^\n]+\n)+$/u);
});

test("RFC 23 rule 17: a hook that would have to run stops the start, and one that rests is named", async () => {
  const hook = (on: string) =>
    `export default { kind: "hook", id: "app.guard", on: "${on}", at: "inside", run() { console.log("ran"); } };`;
  const refused = await run(await appOf({ "hooks/guard.ts": hook("ticket.close") }));
  assert.deepEqual(refused, {
    ...{ status: 1, stdout: "" },
    stderr: `error action.invalid_hook
  app.guard would have to run, and the framework cannot run a hook with "at": "inside" yet.
  Where: hooks/guard.ts: app.guard
  Fix: take the hook out until it can.
`,
  });
  const { stdout, stderr } = await run(await appOf({ "hooks/guard.ts": hook("crm.deal.close") }));
  assert.equal(stdout, "");
  assert.match(
    stderr,
    /^The hook app\.guard on crm\.deal\.close rests, because the app has no plugin crm\.\nwaiting database\.unavailable\n/u,
  );
});

test("S-057.4 no message of the start shows a secret that stands in a hook", async () => {
  const withSecret = (id: string, on: string) => ({
    "app.config.json": {
      app: "helpdesk",
      plugins: ["survey"],
      settings: { survey: { password: "env:SURVEY_PASSWORD" } },
    },
    "node_modules/survey/plugin.manifest.json": {
      ...{ format: 1, key: "survey", module: "./index.js" },
      settings: { type: "object", properties: { password: { type: "string", secret: true } } },
    },
    "hooks/guard.ts": `export default { kind: "hook", id: "${id}", on: "${on}", at: "before", run() {} };`,
  });
  process.env.SURVEY_PASSWORD = "hunter2";
  try {
    const reports = [];
    for (const [id, on] of [
      ["app.hunter2", "crm.deal.close"],
      ["app.guard", "crm.hunter2.close"],
      ["app.guard", "ticket.hunter2"],
    ] as const) {
      reports.push((await run(await appOf(withSecret(id, on)))).stderr.split("\n").slice(0, 2));
    }
    assert.deepEqual(reports, [
      [
        "The hook hooks/guard.ts: hooks[0] on crm.deal.close rests, because the app has no plugin crm.",
        "waiting database.unavailable",
      ],
      [
        "The hook app.guard rests, because the app does not have the plugin that it is about.",
        "waiting database.unavailable",
      ],
      ["error action.invalid_hook", "  The text of the problem is left out, because it contains a secret."],
    ]);
  } finally {
    delete process.env.SURVEY_PASSWORD;
  }
});

test("a folder that nobody reads is named behind the error that it causes", async () => {
  const access = import.meta.resolve("@unpublished/contracts");
  const files = {
    "action/register.ts": "export {};",
    "access/phone.ts": `import { allow, defineRole } from "${access}";
export const phone = defineRole("phone", { grants: [allow("customer.register")] });`,
  };
  const { status, stdout, stderr } = await run(await appOf(files));
  assert.deepEqual([status, stdout], [1, ""]);
  assert.equal(
    stderr,
    `error access.invalid_rule
  No collection and no action gives the right "customer.register".
  Where: access/phone.ts: phone: grants[0].right
  Fix: write one of these: "customer.read", "customer.create", "customer.delete", "customer.restore", "customer.update". There is no sign for "all".
warning app.similar_folder
  The framework does not read the folder "action". Its name is close to "actions".
  Where: action/
  Fix: if you mean "actions", move the files there. Otherwise choose a name that is less close.
`,
  );
});
