// Compiles, checks and runs the code of the pages about data, on each server, and does what the page about migrations says.
import assert from "node:assert/strict";
import { globSync } from "node:fs";
import { cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { runIn } from "./support/guide.ts";
import { engine, startDatabase } from "./support/new-app.ts";
import { blocksOf, does, filesOf, site, startedApp, tsc, write } from "./support/site.ts";

const fixtures = join(import.meta.dirname, "fixtures/site");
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
const names = ["invoice", "customer", "offer", "tent", "booking"].flatMap(own);
const more = ["offer.send", "offer.accept", "offer.decline", "offer.reopen", "offer.acceptByPhone", "booking.book",
  "booking.cancel", "invoice.settle", "invoice.postpone", "invoice.repeat", "invoice.settleOldest", "invoice.edit", "invoice.checkUnlocked",
  "invoice.checkUndeclared", "core.member.read"];
export const all = defineRole("all", { grants: [allow([...names, ...more])] });
export const part = defineRole("part", {
  grants: [allow("invoice.read", { where: ({ record }) => record.customer.eq("Harbor") })],
});
`;

test(`${engine}: the pages about data are true`, { timeout: 60_000 }, async (t) => {
  const app = await startedApp(t, engine);
  await startDatabase(t, app);
  for (const page of globSync("data/*.md", { cwd: site })) {
    await write(app, filesOf(await blocksOf(page)));
  }
  await cp(join(fixtures, "data-pages.ts"), join(app, "tests/data-pages.ts"));
  await cp(join(fixtures, "data-routes.txt"), join(app, "routes/check.ts"));
  await write(app, [
    ["tests/data-pages.test.ts", answers],
    ["access/all.ts", roles],
  ]);
  await does(app, "npx fw-dev migrate plan && npx fw-dev migrate finish --name=data");
  await does(app, tsc);
  assert.doesNotMatch(await does(app, "npx fw-dev check"), /route\.for_nobody/u);
  await does(app, "npm test");
});

test(`${engine}: a migration goes as its page says`, { timeout: 60_000 }, async (t) => {
  const app = await startedApp(t, engine);
  await startDatabase(t, app);
  await does(app, "npx fw-dev migrate expand");
  const file = join(app, "schema/invoice.json");
  const schema = JSON.parse(await readFile(file, "utf8")) as { fields: { id: string }[] };
  const change = async (fields: readonly object[]) => {
    await writeFile(file, JSON.stringify({ ...schema, fields }));
  };
  const language = {
    id: "fld_invoice_language",
    name: "language",
    type: "string",
    max: 2,
    required: true,
    personal: false,
  };
  await write(app, filesOf(await blocksOf("data/migrations.md")));

  await change([...schema.fields, language]);
  const planned = await does(app, "npx fw-dev migrate plan --answers=answers.json");
  assert.match(planned, /add invoice\.language \(app\): instant/u);
  await does(app, "npx fw-dev migrate finish --name=add-language && npx fw-dev migrate expand");
  assert.match(await does(app, "npx fw-dev migrate contract --try"), /migration\.too_early|unsupported/u);

  await change([...schema.fields.filter(({ id }) => id !== "fld_invoice_email"), language]);
  const lost = await runIn(app, "npx fw-dev migrate plan");
  assert.equal(lost.exitCode, 3);
  const [, needed = ""] = /the file for --answers holds: (.*)$/mu.exec(lost.output) ?? [];
  await writeFile(join(app, "yes.json"), needed);
  await does(app, "npx fw-dev migrate plan --answers=yes.json");
  await does(app, "npx fw-dev migrate finish --name=no-email && npx fw-dev migrate expand");
  // One that is open does not keep a later one from being expanded.
  await change([
    ...schema.fields.filter(({ id }) => id !== "fld_invoice_email"),
    language,
    { ...language, id: "fld_x", name: "note", required: false },
  ]);
  await does(app, "npx fw-dev migrate plan && npx fw-dev migrate finish --name=note && npx fw-dev migrate expand");

  await change([
    ...schema.fields.map((field) => (field.id === "fld_invoice_due" ? { ...field, type: "datetime" } : field)),
  ]);
  const refused = await runIn(app, "npx fw-dev migrate plan");
  assert.match(refused.output, /migration\.unsupported_change/u);
});
