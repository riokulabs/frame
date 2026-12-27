// Compiles, checks and runs the code of the pages about your code, events and fixed times, in one app.
import { cp } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { engine, startDatabase } from "./support/new-app.ts";
import { blocksOf, does, filesOf, startedApp, tsc, write } from "./support/site.ts";

/** What the pages say of their examples is in the fixture. */
const answers = `import { join } from "node:path";
import { test } from "node:test";
import { testApp } from "@unpublished/testing";
import * as pages from "./code-pages.ts";

const app = await testApp(join(import.meta.dirname, ".."));
for (const [name, page] of Object.entries(pages)) {
  test(name, () => page(app));
}
`;

test(`${engine}: the code of the pages about your code, events and fixed times works`, {
  timeout: 60_000,
}, async (t) => {
  process.env["PAYMENT_KEY"] = "only-for-this-computer"; // A test does not read `.env`.
  const app = await startedApp(t, engine);
  await startDatabase(t, app);
  for (const page of ["services", "clients-and-secrets", "actions", "hooks", "events", "fixed-times"]) {
    await write(app, filesOf(await blocksOf(`core/${page}.md`)));
  }
  await cp(join(import.meta.dirname, "fixtures/site/code-pages.ts"), join(app, "tests/code-pages.ts"));
  await write(app, [["tests/code-pages.test.ts", answers]]);
  await does(app, tsc);
  await does(app, "npx fw-dev check");
  await does(app, "npm test");
});
