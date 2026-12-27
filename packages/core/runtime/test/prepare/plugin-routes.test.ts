// A route of a plugin that changes something is an action of that plugin, so the app has to allow what it writes.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { address, appWith, example, migrated } from "../support/example-app.ts";

const sdk = join(import.meta.dirname, "../../../../public/sdk");
const note = {
  ...{ format: 1, id: "col_note", name: "survey.note", plural: "notes", scope: "workspace" },
  fields: [{ id: "fld_text", name: "text", type: "text", personal: false }],
};

interface Signed {
  /** More of the manifest. */
  readonly manifest: object;
  readonly environment: Readonly<Record<string, string>>;
}
/** `effects` stands in the route and in the manifest alike. With `signed`, the route takes signed messages. */
async function prepared(effects: object, config: object = {}, signed?: Signed) {
  const route = { action: "survey.note.answer", ...effects };
  const manifest = {
    ...{ format: 1, framework: "~0.0.0", key: "survey", module: "./index.js", schema: ["survey.note"] },
    routes: [{ name: "POST /survey", ...route, ...(signed && { from: "signed" }) }],
    ...signed?.manifest,
  };
  const from = signed ? 'from: signed(standardWebhooks, { secret: "setting:webhookSecret" }), once: false,' : "";
  const folder = await appWith({
    ...{ ...example, "package.json": { type: "module" } },
    "app.config.json": { app: "helpdesk", plugins: ["survey"], ...config },
    "node_modules/survey/package.json": { type: "module" },
    "node_modules/survey/schema/note.json": note,
    "node_modules/survey/plugin.manifest.json": manifest,
    "node_modules/survey/index.js": `import { definePlugin, route, signed, standardWebhooks } from "@unpublished/sdk";
      export default definePlugin({ key: "survey", contributes: [
        route("POST /survey", { ...${JSON.stringify(route)}, ${from} handle: () => "" }) ] });`,
  });
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(sdk, join(folder, "node_modules/@unpublished/sdk"));
  return signed === undefined
    ? prepareApp(folder, {}, { outside: false })
    : prepareApp(await migrated(folder), { ...address, ...signed.environment });
}

test("(S) a route of a plugin writes what belongs to others only with a yes of the app, also through what it calls", async () => {
  const yes = { mayWrite: { survey: ["ticket"] } };
  for (const effects of [{ writes: ["ticket"] }, { writes: [], calls: ["ticket.create"] }]) {
    const refused = await prepared(effects);
    assert.ok(!refused.ok);
    assert.deepEqual(
      refused.problems.map(({ code }) => code),
      ["action.write_not_allowed"],
    );
    const allowed = await prepared(effects, yes);
    assert.ok(allowed.ok, JSON.stringify(allowed));
    // The mark comes from who brought it, and an edge offers only actions without an address of their own.
    const action = allowed.value.actions.catalog.find(({ name }) => name === "survey.note.answer");
    assert.deepEqual([action?.owner, action?.heldTo], ["survey", "survey.system"]);
    assert.ok(allowed.value.byRoute.has("survey.note.answer"));
  }
  const own = await prepared({ writes: [], heldTo: "core.owner" });
  assert.ok(!own.ok, "nothing that a plugin writes sets the mark");
});

test("(S) a signed route whose secret is missing, no secret or no key stops the start, and no text shows it", async () => {
  const start = (setting: object, value?: string, more: Signed["environment"] = {}) =>
    prepared(
      { writes: [], runsAs: "survey.system" },
      {
        mayOpen: { survey: { "POST /survey": { from: "signed", runsAs: true } } },
        ...(value !== undefined && { settings: { survey: { webhookSecret: value } } }),
      },
      {
        manifest: {
          runsAs: { role: "survey.system", grants: ["survey.note.answer"] },
          settings: { type: "object", properties: { webhookSecret: { type: "string", ...setting } } },
        },
        environment: { SURVEY_SECRET: "hunter2", ...more },
      },
    );
  const secret = { secret: true };
  const cases: readonly [Awaited<ReturnType<typeof start>>, why: string][] = [
    [await start(secret), "this setting has no value"],
    [await start({}, "hunter2"), 'the manifest of the plugin has no such setting with "secret": true'],
    [await start(secret, "env:SURVEY_SECRET"), "it cannot be a key for this signature"],
  ];
  for (const [outcome, why] of cases) {
    assert.ok(!outcome.ok, why);
    assert.deepEqual(
      outcome.problems.map(({ code, message }) => [code, message]),
      [["route.invalid", `The secret of the route POST /survey cannot be used: ${why}.`]],
    );
    assert.doesNotMatch(JSON.stringify(outcome.problems), /hunter2/u);
  }
  // The settings of the app say that it has many companies, and the route does not say for which one a message is.
  const many = { APP__CORE__WORKSPACES: "many", APP__CORE__CONTROL_DATABASE_NAME: "helpdesk_control" };
  const outcome = await start(secret, undefined, many);
  assert.ok(!outcome.ok);
  assert.match(
    JSON.stringify(outcome.problems),
    /many workspaces, and the route POST \/survey does not say for which one/u,
  );
});
