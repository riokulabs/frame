import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { appWith, example } from "../support/example-app.ts";

const script = 'import { runApp } from "@unpublished/runtime"; await runApp(process.argv[1]);';

/** An app with a plugin that says that it was started, and then fails, so that the process ends without a signal. */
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

function run(app: string) {
  const { status, stdout, stderr } = spawnSync(process.execPath, ["--input-type=module", "--eval", script, app], {
    ...{ cwd: import.meta.dirname, encoding: "utf8", timeout: 10_000 }, // From here, the name of the package is found.
  });
  return { status, stdout, stderr };
}

test("RFC 20 rule 35: mistakes in a schema file and in an action's file are reported, and nothing is started", async () => {
  const { status, stdout, stderr } = run(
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
    name: "ticket.escalate", summary: "Does it.", input: {}, output: {}, risk: "low", writes: ["ticket.status"], run() {},
  };`;
  const { status, stdout, stderr } = run(await appOf({ "actions/escalate.ts": action }));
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

test("RFC 20 rule 9: a warning of merging is not printed, and the app is started", async () => {
  const { status, stdout, stderr } = run(await appOf({}));
  assert.deepEqual([status, stdout], [1, "started\n"]);
  assert.match(stderr, /^error plugin\.start_failed\n(?: {2}[^\n]+\n)+$/u);
});

test("RFC 23 rule 17: a hook that would have to run stops the start, and one that rests is named", async () => {
  const hook = (on: string) =>
    `export default { id: "app.guard", on: "${on}", at: "before", run() { console.log("ran"); } };`;
  const refused = run(await appOf({ "hooks/guard.ts": hook("ticket.close") }));
  assert.deepEqual(refused, {
    ...{ status: 1, stdout: "" },
    stderr: `error action.invalid_hook
  app.guard would have to run, and the framework cannot run a hook yet.
  Where: hooks/guard.ts: app.guard
  Fix: take the hook out until it can.
`,
  });
  const { stdout, stderr } = run(await appOf({ "hooks/guard.ts": hook("crm.deal.close") }));
  assert.equal(stdout, "started\n");
  assert.match(
    stderr,
    /^The hook app\.guard on crm\.deal\.close rests, because the app has no plugin crm\.\nerror plugin\.start_failed\n/u,
  );
});
