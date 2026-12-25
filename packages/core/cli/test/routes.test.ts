import assert from "node:assert/strict";
import { test } from "node:test";
import { appWith, plugin } from "./support/app.ts";
import { runBeside } from "./support/program.ts";

const files = {
  "routes/a.ts": `import { around, route } from "@unpublished/sdk";
export const second = around("*", (_, next) => next());
export const first = around("/internal/*", { roles: ["owner"] });
export const list = route("GET /:area/list", { handle: () => "" });
export const hello = route("GET /hello", { from: "anyone", runsAs: "reporter", handle: () => "" });
export const plain = route("GET /plain", { from: "anyone", handle: () => "" });`,
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
export const reporter = defineRole("reporter", { grants: [allow("note.read")] });`,
};

test("shows every route, and behind the name of one its rules in the order in which they run", async () => {
  const app = await appWith({}, files);
  const list = [
    "GET /:area/list in routes/a.ts, for every member",
    "  1. * in routes/a.ts, with code",
    "  2. /internal/* in routes/a.ts, only for the role owner, only for some of its addresses",
  ];
  const { status, stdout, stderr } = await runBeside(app, ["routes"]);
  const hello = ["GET /hello in routes/a.ts, for anyone, runs as reporter", "  1. * in routes/a.ts, with code"];
  const plain = ["GET /plain in routes/a.ts, for anyone, reads no records", "  1. * in routes/a.ts, with code"];
  assert.deepEqual(
    [status, stderr, stdout.trimEnd().split("\n").toSorted()],
    [0, "", [...hello, ...plain, ...list].toSorted()],
  );
  // Its rights are open to anybody there, so the start and the check name it too.
  const checked = await runBeside(app, ["check"]);
  assert.match(checked.stdout + checked.stderr, /without a sign-in: .*GET \/hello \(with the role reporter\)/u);
  const one = await runBeside(app, ["routes", "GET /:area/list"]);
  assert.deepEqual([one.status, one.stdout.trimEnd().split("\n")], [0, list]);
  const wrong = await runBeside(app, ["routes", "GET /helo", "--json"]);
  const [problem] = JSON.parse(wrong.stdout).problems;
  assert.deepEqual([wrong.status, problem.fix], [2, 'write "GET /hello" if you mean that.']);
});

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
    "node_modules/list/plugin.manifest.json": { format: 1, key: "list", module: "./index.js", answers: ["/api/list"] },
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
      ...{ format: 1, key: "survey", module: "./index.js" },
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
  const one = await runBeside(app, ["routes", "GET /survey/open"]);
  const line = 'GET /survey/open of the plugin survey, closed: the app has not opened it in "mayOpen"';
  assert.deepEqual([one.status, one.stdout.trimEnd()], [0, line]);
  const checked = await runBeside(app, ["check"]);
  assert.match(
    checked.stdout + checked.stderr,
    /GET \/survey\/open of the plugin survey is closed, because the app has not opened it/u,
  );
  assert.match(
    checked.stdout + checked.stderr,
    /POST \/api\/list is closed, and whoever has the right note\.add still gets there by: POST \/api\/list\/:id/u,
  );
  // Nobody knows then what an app has to change.
  for (const more of [
    "throw new Error('hunter2');",
    "return { ok: true, offers: [], documents: {}, routes: ['GET /hunter2'] };",
  ]) {
    const broken = await runBeside(await appWith({ list: "" }, edge(more)), ["check", "--json"]);
    const [problem] = JSON.parse(broken.stdout).problems;
    assert.deepEqual([broken.status, problem.code], [1, "plugin.describe_failed"]);
    assert.doesNotMatch(broken.stdout, /hunter2/u);
  }
});
