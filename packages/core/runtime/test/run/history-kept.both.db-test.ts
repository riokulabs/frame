// How long the history of a record is shown in a started app, by its two settings.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { ana, started } from "../support/app-with-rest.ts";

const files = {
  "features/articles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const all = ["article.create", "article.read", "article.update"];
    export const author = defineRole("author", { grants: all.map((right) => allow(right)) });`,
  "schema/article.json": {
    ...{ format: 1, id: "col_article", name: "article", plural: "articles", scope: "workspace" },
    fields: ["text", "stage"].map((name) => ({
      ...{ id: `fld_article_${name}`, name, type: "string", required: true, personal: true },
    })),
  },
};
const settings = { APP__CORE__KEEP_HISTORY: "60 days", APP__CORE__KEEP_VALUES: "30 days" };
/** How many days ago each version was saved. */
const ages = [63, 61, 59, 31, 29];

test("(S) S-049 an old value and an old entry are in no answer once the days in the settings are over", async (t) => {
  const { database, workspace, send, sendRaw } = await started(t, undefined, settings, files);
  await addMember(database, workspace, { user: ana, roles: ["author"], known: ["author"] });
  const { json } = await send("POST", "/api/v1/articles", { as: ana, body: { text: "one", stage: "draft" } });
  const article = `/api/v1/articles/${json.id}`;
  const change = (version: number, body: object) =>
    send("PATCH", article, { as: ana, headers: { "if-match": `"${version}"` }, body });
  for (const [index, body] of [{ stage: "public" }, { text: "two" }, { text: "three" }, { text: "four" }].entries()) {
    assert.equal((await change(index + 1, body)).status, 200);
  }
  for (const [index, days] of ages.entries()) {
    const at = `date_trunc('milliseconds', now()) - interval '${days} days'`;
    const own = `record = '${json.id}' AND version = ${index + 1}`;
    for (const table of ["sys_commit", "sys_change", "sys_change_values", "sys_change_large"]) {
      await sendRaw(`CALL sys_add_month('${table}', (${at})::date)`);
    }
    await sendRaw(`UPDATE sys_commit SET at = ${at} WHERE id = (SELECT "commit" FROM sys_change WHERE ${own})`);
    await sendRaw(`UPDATE sys_change_values SET at = (SELECT at FROM sys_commit
      WHERE id = (SELECT "commit" FROM sys_change WHERE ${own})) WHERE ${own}`);
    await sendRaw(`UPDATE sys_change SET at = (SELECT at FROM sys_commit WHERE id = sys_change."commit") WHERE ${own}`);
  }

  const past = await send("GET", `${article}/.history`, { as: ana });
  assert.deepEqual(
    past.json.entries.map(({ version, kept, fields }: Record<string, unknown>) => ({ version, kept, fields })),
    [
      { version: 5, kept: true, fields: [{ field: "text", old: "three", new: "four" }] },
      { version: 4, kept: false, fields: [{ field: "text" }] },
      { version: 3, kept: false, fields: [{ field: "text" }] },
    ],
  );
  // The change of the stage is too old to be named to somebody who has seen the first version.
  const late = await change(1, { text: "five" });
  assert.deepEqual(
    [late.status, late.json.code, late.json.current],
    [412, "data.version_conflict", { version: 5, changed: ["text"] }],
  );
});
