// Compiles, checks and runs the code of the pages in site/, on each server. Getting started has a test of its own.
import assert from "node:assert/strict";
import { cp, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { engine, startDatabase } from "./support/new-app.ts";
import { blocksOf, createApp, does, filesOf, tsc, write } from "./support/site.ts";

const steps = ["resolve", "migrate plan", "migrate finish --name=invoices"];

/** What the page says of its examples is in the fixture. */
const answersOfRoutes = `import { join } from "node:path";
import { test } from "node:test";
import { testApp } from "@unpublished/testing";
import { checkRoutesPage } from "./routes-page.ts";

const app = await testApp(join(import.meta.dirname, ".."));
test("the answers and the errors are those of the page", () => checkRoutesPage(app));
`;

/** Has the right that the page warns about. */
const editor = `import { allow, defineRole } from "@unpublished/sdk";
export const editor = defineRole("editor", { grants: [allow("invoice.read"), allow("invoice.update")] });
`;

test(`${engine}: the code of each page works`, { timeout: 120_000 }, async (t) => {
  const app = await createApp(t, engine);
  const clone = dirname(app);
  // The other pages go on where Getting started ends.
  await write(app, filesOf(await blocksOf("getting-started.md")));
  for (const step of steps) {
    await does(app, `npx fw-dev ${step}`);
  }
  await startDatabase(t, app);

  for (const page of ["core/routes.md", "core/jobs.md", "reference/sdk/job.md"]) {
    await t.test(page, async () => {
      const own = join(clone, page.replaceAll(/\W/gu, "-"));
      await cp(app, own, { recursive: true });
      const files = filesOf(await blocksOf(page));
      assert.ok(files.length > 0);
      await write(own, files);
      if (page === "core/routes.md") {
        await cp(join(import.meta.dirname, "fixtures/site/routes-page.ts"), join(own, "tests/routes-page.ts"));
        await write(own, [
          ["tests/routes-page.test.ts", answersOfRoutes],
          ["access/editor.ts", editor],
        ]);
        await rm(join(own, "tests/unpaid.test.ts")); // Its accountant may create an invoice over REST.
      }
      await does(own, tsc);
      const said = await does(own, "npx fw-dev check");
      assert.doesNotMatch(said, /route\.for_nobody/u);
      await does(own, "npm test");
    });
  }

  await t.test("introduction.md", async () => {
    const own = join(clone, "introduction");
    await does(join(clone, "empty"), `npx fw-dev create '${own}' --engine=${engine}`);
    await write(own, filesOf(await blocksOf("introduction.md")));
    for (const line of [...steps, "check"]) {
      await does(own, `npx fw-dev ${line}`);
    }
    await does(own, tsc);
  });
});
