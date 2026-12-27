// Compiles, checks and runs the code of the pages about data, on each server.
import { cp } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { engine, startDatabase } from "./support/new-app.ts";
import { does, runPage, startedApp, write } from "./support/site.ts";

const fixtures = join(import.meta.dirname, "fixtures/site");
/** What the pages say of their examples is in the fixture. */
const answersOf = (page: string) => `import { join } from "node:path";
import { test } from "node:test";
import { testApp } from "@unpublished/testing";
import { ${page} } from "./data-pages.ts";

const app = await testApp(join(import.meta.dirname, ".."));
test("the answers are those of the page", () => ${page}(app));
`;
/** Those who see less than the accountant, or may delete. */
const readers = `import { allow, defineRole } from "@unpublished/sdk";
export const clerk = defineRole("clerk", {
  grants: [allow("invoice.read", { fields: ["customer", "email", "due", "status"] })],
});
export const part = defineRole("part", { grants: [allow("invoice.read", { where: ({ record }) => record.status.eq("open") })] });
`;
const remover = `import { allow, defineRole } from "@unpublished/sdk";
export const remover = defineRole("remover", {
  grants: [
    allow(["invoice.read", "line.read", "product.read", "product.create", "product.delete", "invoice.checkDelete"]),
  ],
});
`;

test(`${engine}: the pages about data are true`, { timeout: 120_000 }, async (t) => {
  const app = await startedApp(t, engine);
  await startDatabase(t, app);

  await t.test("reading", () =>
    runPage(app, "data/reading.md", async (own) => {
      await cp(join(fixtures, "data-pages.ts"), join(own, "tests/data-pages.ts"));
      await cp(join(fixtures, "data-routes.txt"), join(own, "routes/check.ts"));
      await write(own, [
        ["tests/data-pages.test.ts", answersOf("readingPage")],
        ["access/readers.ts", readers],
      ]);
    }),
  );
  await t.test("relations", () =>
    runPage(app, "data/relations.md", async (own) => {
      await cp(join(fixtures, "data-pages.ts"), join(own, "tests/data-pages.ts"));
      await cp(join(fixtures, "relation-routes.txt"), join(own, "routes/check.ts"));
      await write(own, [
        ["tests/data-pages.test.ts", answersOf("relationsPage")],
        ["access/remover.ts", remover],
      ]);
      await does(own, "npx fw-dev migrate plan && npx fw-dev migrate finish --name=lines");
    }),
  );
});
