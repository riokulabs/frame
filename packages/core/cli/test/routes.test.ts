import assert from "node:assert/strict";
import { test } from "node:test";
import { appWith, plugin } from "./support/app.ts";
import { runBeside } from "./support/program.ts";

const files = {
  "routes/a.ts": `import { around, route } from "@unpublished/sdk";
export const second = around("*", (_, next) => next());
export const first = around("/internal/*", { roles: ["core.owner"] });
export const list = route("GET /:area/list", { handle: () => "" });
export const hello = route("GET /hello", { from: "anyone", runsAs: "reporter", handle: () => "" });
export const plain = route("GET /plain", { from: "anyone", handle: () => "" });`,
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
export const reporter = defineRole("reporter", { grants: [allow("note.read")] });`,
};

test("a rule that a plugin makes is refused: the app alone says who may do what", async () => {
  const before = 'import { around } from "@unpublished/sdk";\naround("*", () => "from the plugin");';
  const { status, stdout } = await runBeside(await appWith({ csat: plugin("csat", before) }, files), [
    "check",
    "--json",
  ]);
  const problems: { code: string }[] = JSON.parse(stdout).problems;
  assert.deepEqual([status, problems.map(({ code }) => code)], [1, ["plugin.manifest_mismatch"]]);
});

test("routes shows what is left of the addresses of a plugin, and check names the other ways to a closed one", async () => {
  const listing = (more = "") => `import { definePlugin } from "@unpublished/sdk";
    const at = (address, offers) => ({ address, offers });
    export default definePlugin({ key: "list", async answer() { return { status: 200 }; }, describe() {
      ${more}
      return { ok: true, offers: [], documents: {}, routes: [at("GET /api/list", "note.read"),
        at("GET /api/list/{id}", "note.read"), at("POST /api/list", "note.add"), at("POST /api/list/{id}", "note.add")] }; } });`;
  const edge = (more?: string) => ({
    "node_modules/list/plugin.manifest.json": {
      format: 1,
      framework: "~0.0.0",
      key: "list",
      module: "./index.js",
      answers: ["/api/list"],
    },
    "node_modules/list/index.js": listing(more),
  });
  const changes = {
    "routes/a.ts": `import { extend, remove, replace } from "@unpublished/sdk";
      export const more = extend("GET /api/list/:id", { after: () => ({}) });
      export const list = replace("GET /api/list", { handle: () => "" });
      export const none = remove("POST /api/list");`,
  };
  const survey = `import { definePlugin, route } from "@unpublished/sdk";
    export default definePlugin({ key: "survey", contributes: [
      route("GET /survey", { handle: () => "" }), route("GET /survey/open", { from: "anyone", handle: () => "" }) ] });`;
  const stated = {
    "node_modules/survey/plugin.manifest.json": {
      ...{ format: 1, framework: "~0.0.0", key: "survey", module: "./index.js" },
      routes: [{ name: "GET /survey" }, { name: "GET /survey/open", from: "anyone" }],
    },
  };
  const app = await appWith({ list: "", survey }, { ...edge(), ...changes, ...stated });
  const { stdout, stderr } = await runBeside(app, ["routes"]);
  assert.deepEqual(
    stdout.trimEnd().split("\n"),
    [
      "GET /survey of the plugin survey, for every member",
      "GET /api/list in routes/a.ts, for every member",
      'GET /survey/open of the plugin survey, closed: the app has not opened it in "mayOpen"',
      "GET /api/list/:id of the plugin list, with more from routes/a.ts",
      "POST /api/list/:id of the plugin list",
    ],
    stderr,
  );
  const checked = await runBeside(app, ["check"]);
  assert.match(
    checked.stdout + checked.stderr,
    /GET \/survey\/open of the plugin survey is closed, because the app has not opened it/u,
  );
  assert.match(
    checked.stdout + checked.stderr,
    /POST \/api\/list is closed, and whoever has the right note\.add still gets there by: POST \/api\/list\/:id/u,
  );
});

test("(S) routes says which right a caller needs, and with a mistake in the app the same as check", async () => {
  const pay = `import { route } from "@unpublished/sdk";
    const changes = { action: "note.pay", writes: ["note"], handle: () => "" };
    export const pay = route("POST /pay", changes);
    export const settle = route("POST /settle", { ...changes, action: "note.settle", roles: ["reporter"] });`;
  const grants = 'grants: [allow("note.read"), allow("note.pay"), allow("note.settle")]';
  const roles = files["access/roles.ts"].replace('grants: [allow("note.read")]', grants);
  const app = await appWith({}, { "routes/a.ts": pay, "access/roles.ts": roles });
  const { stdout, stderr } = await runBeside(app, ["routes"]);
  assert.deepEqual(
    stdout.trimEnd().split("\n"),
    [
      'POST /pay in routes/a.ts, for members with the right "note.pay"',
      'POST /settle in routes/a.ts, for members with the role reporter and the right "note.settle"',
    ],
    stderr,
  );
  const wrong = await appWith({}, { "access/roles.ts": roles.replace("note.read", "note.raed") });
  const [ofRoutes, ofCheck] = await Promise.all(
    ["routes", "check"].map(async (command) => {
      const { status, stdout: json } = await runBeside(wrong, [command, "--json"]);
      return { status, problems: JSON.parse(json).problems };
    }),
  );
  assert.equal(ofRoutes?.problems[0].code, "access.invalid_rule");
  assert.deepEqual(ofRoutes, ofCheck);
});
