// Compiles, checks and runs the code of the pages about people, in one app. The pages bring their own tests.
import { test } from "node:test";
import { engine, startDatabase } from "./support/new-app.ts";
import { runPage, startedApp } from "./support/site.ts";

test(`${engine}: the code of the pages about people works`, { timeout: 60_000 }, async (t) => {
  const app = await startedApp(t, engine);
  await startDatabase(t, app);
  await runPage(app, ["people/members.md", "people/roles.md", "people/restrictions.md"]);
});
