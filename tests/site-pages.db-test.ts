// Compiles, checks and runs the code of the first pages in site/, on each server. Getting started has a test of its own.
import { cp, mkdir, readFile, symlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { engine, startDatabase } from "./support/new-app.ts";
import { blocksOf, does, filesOf, runPage, startedApp, tsc, write } from "./support/site.ts";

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

/** Those of the pages. The pages show parts of this configuration. */
const plugins = ["board", "diary", "labels", "letters", "limits", "hello", "welcome"];
async function enablePlugins(own: string): Promise<void> {
  const config = JSON.parse(await readFile(join(own, "app.config.json"), "utf8"));
  config.plugins.push(...plugins);
  config.providers["text.greeting"] = "hello";
  config.mayUse = { diary: ["invoice.read"], limits: ["invoice.read"] };
  await write(own, [["app.config.json", JSON.stringify(config)]]);
  await mkdir(join(own, "node_modules"), { recursive: true });
  for (const plugin of plugins) {
    await symlink(`../plugins/${plugin}`, join(own, "node_modules", plugin));
  }
  for (const line of ["resolve", "migrate plan", "migrate finish --name=plugins"]) {
    await does(own, `npx fw-dev ${line}`);
  }
}

test(`${engine}: the code of each page works`, { timeout: 120_000 }, async (t) => {
  const app = await startedApp(t, engine);
  await startDatabase(t, app);

  await t.test("core/routes.md", () =>
    runPage(app, "core/routes.md", async (own) => {
      await cp(join(import.meta.dirname, "fixtures/site/routes-page.ts"), join(own, "tests/routes-page.ts"));
      await write(own, [
        ["tests/routes-page.test.ts", answersOfRoutes],
        ["access/editor.ts", editor],
      ]);
    }),
  );
  for (const page of [
    "core/jobs.md",
    "reference/sdk/job.md",
    "working/tests.md",
    "working/errors.md",
    "programs/rest.md",
  ]) {
    await t.test(page, () => runPage(app, page));
  }
  await t.test("plugins/", () =>
    runPage(
      app,
      ["writing", "hooks-and-jobs", "capabilities", "testing"].map((page) => `plugins/${page}.md`),
      enablePlugins,
    ),
  );
  await t.test("introduction.md", async () => {
    const own = join(dirname(app), "introduction");
    await does(join(dirname(app), "empty"), `npx fw-dev create '${own}' --engine=${engine}`);
    await write(own, filesOf(await blocksOf("introduction.md")));
    for (const line of ["resolve", "migrate plan", "migrate finish --name=invoices", "check"]) {
      await does(own, `npx fw-dev ${line}`);
    }
    await does(own, tsc);
  });
});
