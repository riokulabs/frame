// Compiles, checks and runs the code of the pages about people and about data, each group in one app.
import assert from "node:assert/strict";
import { globSync } from "node:fs";
import { cp } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { engine, startDatabase } from "./support/new-app.ts";
import { blocksOf, does, filesOf, runPage, site, startedApp, tsc, write } from "./support/site.ts";

/** What the pages say of their examples is in the fixture. */
const answers = `import { join } from "node:path";
import { test } from "node:test";
import { testApp } from "@unpublished/testing";
import * as pages from "./data-pages.ts";

const app = await testApp(join(import.meta.dirname, ".."));
for (const [name, page] of Object.entries(pages)) {
  test(name, () => page(app));
}
`;
const roles = `import { allow, defineRole } from "@unpublished/sdk";
const own = (name: string) =>
  ["read", "create", "update", "delete", "restore"].map((word) => \`\${name}.\${word}\`);
const names = ["invoice", "customer", "offer", "tent", "booking", "line", "product", "bundle"].flatMap(own);
const more = ["offer.send", "offer.accept", "offer.decline", "offer.reopen", "offer.acceptByPhone", "booking.book",
  "booking.cancel", "invoice.settle", "invoice.postpone", "invoice.repeat", "invoice.settleOldest", "invoice.edit", "invoice.addLine",
  "bundle.addProduct", "bundle.removeProduct", "core.member.read"];
export const lines = defineRole("lines", { grants: [allow(["line.delete", "line.restore"])] });
export const all = defineRole("all", { grants: [allow([...names, ...more])] });
`;

test(`${engine}: the pages about people and data are true`, { timeout: 60_000 }, async (t) => {
  const app = await startedApp(t, engine);
  await startDatabase(t, app);
  // These bring their own tests.
  await runPage(app, ["people/members.md", "people/roles.md", "people/restrictions.md"]);
  for (const page of globSync("data/*.md", { cwd: site })) {
    await write(app, filesOf(await blocksOf(page)));
  }
  await cp(join(import.meta.dirname, "fixtures/site/data-pages.ts"), join(app, "tests/data-pages.ts"));
  await write(app, [
    ["tests/data-pages.test.ts", answers],
    ["access/all.ts", roles],
  ]);
  await does(app, "npx fw-dev migrate plan && npx fw-dev migrate finish --name=data");
  await does(app, tsc);
  assert.doesNotMatch(await does(app, "npx fw-dev check"), /route\.for_nobody/u);
  await does(app, "npm test");
});
