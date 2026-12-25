// A route of a plugin that changes something is an action of that plugin, so the app has to allow what it writes.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { appWith, example } from "../support/example-app.ts";

const sdk = join(import.meta.dirname, "../../../../public/sdk");
const note = {
  ...{ format: 1, id: "col_note", name: "survey.note", plural: "notes", scope: "workspace" },
  fields: [{ id: "fld_text", name: "text", type: "text", personal: false }],
};

/** `effects` stands in the route and in the manifest alike. */
async function prepared(effects: object, config: object = {}) {
  const route = { action: "survey.note.answer", ...effects };
  const manifest = { format: 1, key: "survey", module: "./index.js", schema: ["survey.note"] };
  const folder = await appWith({
    ...{ ...example, "package.json": { type: "module" } },
    "app.config.json": { app: "helpdesk", plugins: ["survey"], ...config },
    "node_modules/survey/package.json": { type: "module" },
    "node_modules/survey/schema/note.json": note,
    "node_modules/survey/plugin.manifest.json": { ...manifest, routes: [{ name: "POST /survey", ...route }] },
    "node_modules/survey/index.js": `import { definePlugin, route } from "@unpublished/sdk";
      export default definePlugin({ key: "survey", contributes: [
        route("POST /survey", { ...${JSON.stringify(route)}, handle: () => "" }) ] });`,
  });
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(sdk, join(folder, "node_modules/@unpublished/sdk"));
  return prepareApp(folder, {}, { outside: false });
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
  const own = await prepared({ writes: [], heldTo: "owner" });
  assert.ok(!own.ok, "nothing that a plugin writes sets the mark");
});
