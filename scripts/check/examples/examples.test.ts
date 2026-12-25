import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { newApp } from "../../../packages/core/cli/src/commands/new-app/new-app.ts";
import { checkExamples, settingsOfNewApp } from "./examples.ts";

const root = join(import.meta.dirname, "../../..");
const { command } = JSON.parse(readFileSync(join(root, "identity.json"), "utf8"));

/** An app with projects, and a route that asks for the collection `asked`. */
const appThatAsks = (asked: string) => ({
  "app.config.json": '{ "app": "shop", "plugins": [] }',
  "package.json": '{ "name": "shop", "private": true, "type": "module" }',
  "schema/project.json": JSON.stringify({
    ...{ format: 1, id: "col_project", name: "project", plural: "projects", scope: "workspace" },
    fields: [{ id: "fld_name", name: "name", type: "string", max: 20, personal: false }],
  }),
  "routes/list.ts": `import { route } from "@unpublished/sdk";
export const list = route("GET /list", { handle: ({ data }) => data.${asked}.find({ limit: 5 }) });
`,
  "tsconfig.json": JSON.stringify(settingsOfNewApp),
  "tests/list.test.ts": "export {};\n",
});

test("what is wrong with one example is named, and the others are checked too", (t) => {
  const copy = mkdtempSync(join(tmpdir(), "examples-"));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  symlinkSync(join(root, "node_modules"), join(copy, "node_modules"));
  const right = appThatAsks("project");
  const { "tsconfig.json": _, ...unchecked } = right;
  const { "tests/list.test.ts": __, ...untested } = right;
  const loose = {
    ...right,
    "tsconfig.json": JSON.stringify({ ...settingsOfNewApp, compilerOptions: { strict: false } }),
  };
  const examples = { right, unchecked, untested, loose, wrong: appThatAsks("projekt") };
  const files = Object.entries(examples).flatMap(([name, app]) =>
    Object.entries(app).map(([file, text]) => {
      const path = `examples/${name}/${file}`;
      mkdirSync(dirname(join(copy, path)), { recursive: true });
      writeFileSync(join(copy, path), text);
      return path;
    }),
  );
  for (const name of Object.keys(examples)) {
    const locked = spawnSync(join(root, "node_modules/.bin", command), ["resolve"], {
      cwd: join(copy, "examples", name),
    });
    assert.equal(locked.status, 0, String(locked.stderr));
  }
  const { problems, note } = checkExamples(copy, ["README.md", "examples/README.md", ...files], command);
  assert.equal(note, "5 examples");
  const expected = [
    /^examples\/unchecked: tsconfig\.json is missing/u,
    /^examples\/untested: it has no test/u,
    /^examples\/loose\/tsconfig\.json: these are not the settings/u,
    /^examples\/wrong: tsc .*\n.*routes\/list\.ts.*projekt/su,
  ];
  assert.equal(problems.length, expected.length, problems.join("\n"));
  for (const [index, pattern] of expected.entries()) {
    assert.match(problems[index] ?? "", pattern);
  }
  assert.deepEqual(checkExamples(copy, ["README.md"], command), { problems: [], note: "0 examples" });
});

test("the settings of an example are those that a new app gets", () => {
  const text = newApp("shop", "postgres").find(({ path }) => path === "tsconfig.json")?.text;
  assert.deepEqual(JSON.parse(text ?? ""), settingsOfNewApp);
});
