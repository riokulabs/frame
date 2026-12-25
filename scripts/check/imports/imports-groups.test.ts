import assert from "node:assert/strict";
import { test } from "node:test";
import { checkImports } from "./imports.ts";
import { corePackages, manifest, tsconfig, workspace } from "./imports-example.ts";

const example = {
  "packages/public/sdk": { imports: ["contracts"], references: ["../../core/contracts"] },
  "packages/capabilities/notify": {
    imports: ["sdk"],
    references: ["../../public/sdk"],
  },
  "packages/capabilities/files": { imports: [], references: [] },
  "packages/plugins/chat": {
    imports: ["sdk", "notify"],
    references: ["../../public/sdk", "../../capabilities/notify"],
  },
  "packages/plugins/drafts": { imports: [], references: [] },
  "apps/shop": {
    imports: ["sdk", "notify", "chat"],
    references: ["../../packages/public/sdk", "../../packages/capabilities/notify", "../../packages/plugins/chat"],
  },
};
const settings = (folder: string, references: string[]) =>
  tsconfig([], {
    references: references.map((path) => ({ path })),
    ...(folder === "apps/shop" ? { extends: "../../tsconfig.base.json" } : {}),
  });
const files: Record<string, string> = {
  ...corePackages(),
  ...Object.fromEntries(
    Object.entries(example).flatMap(([folder, { imports, references }]) => [
      [`${folder}/package.json`, manifest({ dependencies: workspace(imports) })],
      [`${folder}/tsconfig.json`, settings(folder, references)],
      [`${folder}/src/a.ts`, imports.map((name) => `import "@kite/${name}";\n`).join("")],
    ]),
  ),
};
/** What is wrong with the example after `changes`. */
const problems = (changes: Record<string, string> = {}) => checkImports({ ...files, ...changes }, "@kite").problems;

test("accepts what each group may import", () => {
  assert.deepEqual(problems(), []);
});

for (const [folder, other] of [
  ["packages/core/kernel", "sdk"],
  ["packages/core/runtime", "cli"],
  ["packages/core/cli", "sdk"],
  ["packages/core/cli", "chat"],
  ["packages/public/sdk", "cli"],
  ["packages/capabilities/notify", "cli"],
  ["packages/plugins/chat", "cli"],
  ["apps/shop", "cli"],
  ["packages/core/kernel", "chat"],
  ["packages/public/sdk", "kernel"],
  ["packages/public/sdk", "notify"],
  ["packages/capabilities/notify", "contracts"],
  ["packages/capabilities/notify", "files"],
  ["packages/capabilities/notify", "testing"],
  ["packages/capabilities/notify", "chat"],
  ["packages/plugins/chat", "contracts"],
  ["packages/plugins/chat", "calls"],
  ["packages/plugins/chat", "mail"],
  ["packages/plugins/chat", "drafts"],
  ["packages/plugins/chat", "testing"],
  ["apps/shop", "kernel"],
  ["apps/shop", "testing"],
] as const) {
  test(`${folder} may not import ${other}`, () => {
    const found = problems({ [`${folder}/src/b.ts`]: `import "@kite/${other}";` });
    assert.equal(found.length, 1, found.join("\n"));
    const start = `${folder}/src/b.ts:1: ${folder.split("/").at(-1)} may not import ${other} (import rule)`;
    assert.ok(found[0]?.startsWith(start), found[0]);
  });
}

for (const folder of ["packages/core/kernel", "packages/public/sdk", "packages/capabilities/notify", "apps/shop"]) {
  test(`the tests of ${folder} may use testing, listed under devDependencies`, () => {
    const listed = (field: string) => {
      const own = JSON.parse(files[`${folder}/package.json`] ?? "");
      const others = { ...own[field], ...workspace(["testing"]) };
      return { [`${folder}/package.json`]: JSON.stringify({ ...own, [field]: others }) };
    };
    const inTest = { [`${folder}/test/a.test.ts`]: 'import "@kite/testing";' };
    assert.deepEqual(problems({ ...inTest, ...listed("devDependencies") }), []);
    assert.match(problems(listed("dependencies"))[0] ?? "", /package\.json, dependencies: .* may not import testing/);
  });
}

test("an app lists cli, whose command starts it, but no file of the app imports it", () => {
  const listed = {
    "apps/shop/package.json": manifest({ dependencies: workspace([...example["apps/shop"].imports, "cli"]) }),
    "apps/shop/tsconfig.json": settings("apps/shop", [...example["apps/shop"].references, "../../packages/core/cli"]),
  };
  const found = (changes: Record<string, string>) => problems({ ...listed, ...changes });
  assert.deepEqual(found({}), []);
  assert.match(
    found({ "apps/shop/src/b.ts": 'import "@kite/cli";' }).join("\n"),
    /^apps\/shop\/src\/b\.ts:1: shop may not import cli \(import rule\)/,
  );
  assert.match(
    found({
      "packages/plugins/chat/package.json": manifest({ dependencies: workspace(["sdk", "notify", "cli"]) }),
    })[0] ?? "",
    /^packages\/plugins\/chat\/package\.json, dependencies: chat may not import cli/,
  );
});

for (const folder of [
  "packages/core/kernel",
  "packages/public/sdk",
  "packages/capabilities/notify",
  "packages/plugins/chat",
]) {
  test(`${folder} may not even list cli: only an app may`, () => {
    const name = `${folder}/package.json`;
    const own = JSON.parse(files[name] ?? "");
    for (const field of ["dependencies", "devDependencies"]) {
      const listed = JSON.stringify({ ...own, [field]: { ...own[field], ...workspace(["cli"]) } });
      const found = problems({ [name]: listed });
      const start = `${name}, ${field}: ${folder.split("/").at(-1)} may not import cli`;
      assert.ok(
        found.some((problem) => problem.startsWith(start)),
        found.join("\n"),
      );
    }
  });
}

test("a test of a plugin or of an app may not import cli either", () => {
  for (const folder of ["packages/plugins/chat", "apps/shop"]) {
    const found = problems({ [`${folder}/test/a.test.ts`]: 'import "@kite/cli";' });
    assert.equal(found.length, 1, found.join("\n"));
    assert.match(found[0] ?? "", /test\/a\.test\.ts:1: \w+ may not import cli \(import rule\)/);
  }
});

test("cli may import testing in its tests, and nowhere else", () => {
  const own = JSON.parse(files["packages/core/cli/package.json"] ?? "");
  const listed = {
    "packages/core/cli/package.json": JSON.stringify({ ...own, devDependencies: workspace(["testing"]) }),
  };
  const line = 'import "@kite/testing";';
  assert.deepEqual(problems({ ...listed, "packages/core/cli/test/a.test.ts": line }), []);
  const found = problems({ ...listed, "packages/core/cli/src/a.ts": line });
  assert.equal(found.length, 1, found.join("\n"));
  assert.match(found[0] ?? "", /src\/a\.ts:1: cli may not import testing \(import rule\)/);
});

test("a plugin inside an app follows the rules for plugins", () => {
  const folder = "apps/shop/plugins/loyalty";
  const own = {
    [`${folder}/package.json`]: manifest({ dependencies: workspace(["sdk"]) }),
    [`${folder}/tsconfig.json`]: tsconfig([], {
      extends: "../../../../tsconfig.base.json",
      references: [{ path: "../../../../packages/public/sdk" }],
    }),
  };
  assert.deepEqual(problems({ ...own, [`${folder}/src/a.ts`]: 'import "@kite/sdk";' }), []);
  for (const [text, start] of [
    ['import "@kite/kernel";', "loyalty may not import kernel (import rule)"],
    ['import "@kite/chat";', "loyalty may not import chat (import rule)"],
    ['import "../../../src/a.ts";', "loyalty may not import shop (import rule)"],
  ]) {
    const found = problems({ ...own, [`${folder}/src/a.ts`]: text ?? "" });
    assert.ok(found[0]?.startsWith(`${folder}/src/a.ts:1: ${start}`), found[0]);
  }
});

test("refuses a relative path into another group", () => {
  assert.match(
    problems({ "packages/plugins/chat/src/b.ts": 'import "../../../core/kernel/src/index.ts";' }).join("\n"),
    /^packages\/plugins\/chat\/src\/b\.ts:1: chat may not import kernel/,
  );
});

test("outside core and public, the references follow the dependencies", () => {
  assert.deepEqual(
    problems({ "packages/plugins/chat/tsconfig.json": tsconfig([]) }).map((problem) => problem.split(" (")[0]),
    [
      'packages/plugins/chat/tsconfig.json: add { "path": "../../public/sdk" } to "references"',
      'packages/plugins/chat/tsconfig.json: add { "path": "../../capabilities/notify" } to "references"',
    ],
  );
});

test("refuses the same name in two groups", () => {
  assert.match(
    problems({ "packages/plugins/kernel/package.json": manifest() }).join("\n"),
    /^packages\/plugins\/kernel: packages\/core\/kernel has the same name \(import rule\)/,
  );
});

test("tests/ may use every package, but only what its exports offer", () => {
  const inTests = (text: string) => problems({ "tests/leak.test.ts": text });
  assert.deepEqual(
    inTests('import "@kite/kernel";\nimport "@kite/chat";\nawait import(name);\nimport "./rows.ts";'),
    [],
  );
  assert.match(
    inTests('import "@kite/kernel/dist/secret.js";').join("\n"),
    /^tests\/leak\.test\.ts:1: .*\(deep import rule\)/,
  );
  for (const path of [
    "../packages/core/kernel/src/a.ts",
    "../apps/shop/src/a.ts",
    "../node_modules/@kite/kernel/dist/a.js",
  ]) {
    assert.match(inTests(`import "${path}";`).join("\n"), /^tests\/leak\.test\.ts:1: .*\(relative path rule\)/);
  }
});

const helper = "tests/shared/free-port.ts";
const reaching = (folder: string) => ({
  [helper]: 'import "node:net";\nimport "./places.ts";',
  [`packages/core/http/${folder}/a.ts`]: 'import "../../../../tests/shared/free-port.ts";',
});

test("the tests of a package may use a helper in tests/shared/", () => {
  assert.deepEqual(problems(reaching("test")), []);
});

test("src may not use a helper in tests/shared/", () => {
  assert.match(problems(reaching("src")).join("\n"), /^packages\/core\/http\/src\/a\.ts:1: .*\(relative path rule\)/);
});

test("a helper in tests/shared/ reaches no package, no other test and no script, so no border has a way around it", () => {
  // This module could load every package.
  assert.match(
    problems({ [helper]: 'import { createRequire } from "node:module";' }).join("\n"),
    /^tests\/shared\/free-port\.ts:1: /,
  );
  for (const line of [
    ...['import "@kite/kernel";', 'import "pg";', "await import(name);"],
    ...['import "../support/rows.ts";', 'import "../../scripts/check/result.ts";'],
  ]) {
    assert.match(
      problems({ [helper]: line }).join("\n"),
      /^tests\/shared\/free-port\.ts:1: .*\(shared helper rule\)/,
      line,
    );
  }
});
