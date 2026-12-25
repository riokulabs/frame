import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { checkExamples } from "./examples.ts";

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
  "tsconfig.json": JSON.stringify({
    compilerOptions: { module: "nodenext", target: "es2024", types: ["node"], strict: true, noEmit: true },
    include: ["**/*.ts", ".types/**/*"],
  }),
});

test("an error in the types of one example is named, and the others are checked too", (t) => {
  const copy = mkdtempSync(join(tmpdir(), "examples-"));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  symlinkSync(join(root, "node_modules"), join(copy, "node_modules"));
  const { "tsconfig.json": _, ...unchecked } = appThatAsks("project");
  const examples = { right: appThatAsks("project"), unchecked, wrong: appThatAsks("projekt") };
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
  assert.equal(note, "3 examples");
  assert.equal(problems.length, 2, problems.join("\n"));
  assert.match(problems[0] ?? "", /^examples\/unchecked: tsconfig\.json is missing/u);
  assert.match(problems[1] ?? "", /^examples\/wrong: tsc .*\n.*routes\/list\.ts.*projekt/su);
});
