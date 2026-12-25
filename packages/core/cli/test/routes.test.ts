import assert from "node:assert/strict";
import { test } from "node:test";
import { appWith, plugin } from "./support/app.ts";
import { runBeside } from "./support/program.ts";

const files = {
  "routes/a.ts": `import { around, route } from "@unpublished/sdk";
export const second = around("*", (_, next) => next());
export const first = around("/internal/*", { roles: ["owner"] });
export const list = route("GET /:area/list", { handle: () => "" });
export const hello = route("GET /hello", { from: "anyone", handle: () => "" });`,
};

test("shows every route, and behind the name of one its rules in the order in which they run", async () => {
  const app = await appWith({}, files);
  const list = [
    "GET /:area/list in routes/a.ts, for every member",
    "  1. * in routes/a.ts, with code",
    "  2. /internal/* in routes/a.ts, only for the role owner, only for some of its addresses",
  ];
  const { status, stdout, stderr } = await runBeside(app, ["routes"]);
  const hello = ["GET /hello in routes/a.ts, for anyone", "  1. * in routes/a.ts, with code"];
  assert.deepEqual([status, stderr, stdout.trimEnd().split("\n").toSorted()], [0, "", [...hello, ...list].toSorted()]);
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
