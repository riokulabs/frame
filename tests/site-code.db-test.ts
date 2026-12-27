// Compiles, checks and runs the code of the pages about services, clients, actions and hooks, on each server.
import { cp } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { engine, startDatabase } from "./support/new-app.ts";
import { runPage, startedApp, write } from "./support/site.ts";

/** What the pages say of their examples is in the fixture. */
const answersOf = (page: string) => `import { join } from "node:path";
import { test } from "node:test";
import { testApp } from "@unpublished/testing";
import { ${page} } from "./code-pages.ts";

const app = await testApp(join(import.meta.dirname, ".."));
test("the answers are those of the page", () => ${page}(app));
`;

test(`${engine}: the pages about your code are true`, { timeout: 120_000 }, async (t) => {
  process.env["PAYMENT_KEY"] = "only-for-this-computer"; // A test does not read `.env`.
  const app = await startedApp(t, engine);
  await startDatabase(t, app);
  const pages = {
    services: "servicesPage",
    "clients-and-secrets": "clientsPage",
    actions: "actionsPage",
    hooks: "hooksPage",
  };
  for (const [name, check] of Object.entries(pages)) {
    await t.test(name, () =>
      runPage(app, `core/${name}.md`, async (own) => {
        await cp(join(import.meta.dirname, "fixtures/site/code-pages.ts"), join(own, "tests/code-pages.ts"));
        await write(own, [["tests/code-pages.test.ts", answersOf(check)]]);
      }),
    );
  }
});
