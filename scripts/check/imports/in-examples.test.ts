import assert from "node:assert/strict";
import { test } from "node:test";
import { checkImports } from "./imports.ts";

const packages = {
  "packages/public/sdk/package.json": '{ "exports": { ".": "./dist/index.js" } }',
  "packages/core/contracts/package.json": '{ "exports": { ".": "./dist/index.js" } }',
};
const rulesBroken = (files: Record<string, string>) =>
  checkImports({ ...packages, ...files }, "@unpublished").problems.filter((text) =>
    /^(?:examples|tests)\//u.test(text),
  );

test("an example takes its own files and what others install, and nobody builds on it", () => {
  const app = "examples/shop/routes/list.ts";
  const right = 'import { price } from "../services/price.ts";\nimport "node:path";\nimport "stripe";\n';
  assert.deepEqual(rulesBroken({ [app]: `${right}import { route } from "@unpublished/sdk";\n` }), []);
  const wrong = {
    "@unpublished/contracts": "is not for apps",
    "@unpublished/sdk/dist/index.js": 'is not in the "exports"',
    "../../../packages/public/sdk/dist/index.js": "leaves the example",
    "../../other/price.ts": "leaves the example",
  };
  for (const [from, why] of Object.entries(wrong)) {
    const [problem = "", ...more] = rulesBroken({ [app]: `import "${from}";\n` });
    assert.ok(problem.startsWith(`${app}:1: "${from}" ${why}`) && more.length === 0, `${from}: ${problem}`);
  }
  const [problem = ""] = rulesBroken({ "tests/a.test.ts": 'import "../examples/shop/routes/list.ts";\n' });
  assert.match(problem, /goes into an example/u);
});
