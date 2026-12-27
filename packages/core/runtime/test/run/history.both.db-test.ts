// The history of a record in the code of a started app: a route, one that writes, a job and a before hook, which has those of its action.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { addMember } from "@unpublished/control-plane";
import { ana, codeOf, started, tom } from "../support/app-with-rest.ts";

const files = {
  "app.config.json": { app: "helpdesk", plugins: ["@unpublished/edge-rest"] },
  "schema/article.json": {
    ...{ format: 1, id: "col_article", name: "article", plural: "articles", scope: "workspace" },
    fields: [
      { id: "fld_article_text", name: "text", type: "string", required: true, personal: false },
      { id: "fld_article_stage", name: "stage", type: "string", required: true, personal: false },
    ],
  },
  "features/articles.ts": `import { allow, defineHook, defineRole, id, job, route, string } from "@unpublished/sdk";
    const isPublic = { where: ({ record }: any) => record.stage.eq("public") } as const;
    const texts = { ...isPublic, fields: ["text"] } as const;
    const all = ["article.create", "article.read", "article.update", "article.rewrite", "article.tell"];
    export const author = defineRole("author", { grants: all.map((right) => allow(right)) });
    export const visitor = defineRole("visitor", { grants: [allow("article.read", isPublic)] });
    export const robot = defineRole("robot", { grants: [allow("article.read", { ...texts, history: true })] });

    const told: unknown[] = [];
    export const heard = route("GET /told", { handle: () => told });
    const linesOf = ({ entries }: any) => entries.map(({ version, action, by, fields }: any) =>
      [version, action, by.kind, ...fields.map((one: any) => one.field + ": " + one.old + " > " + one.new)].join(", "));

    const params = { article: id("article") };
    export const past = route("GET /past/:article", {
      params, handle: async ({ params, data }) => linesOf(await data.article!.history(params.article)),
    });
    export const rewrite = route("POST /rewrite/:article", {
      params, writes: ["article"], action: "article.rewrite", body: { text: string({ required: true }) },
      handle: async ({ params, body, data }) => {
        await data.article.update(params.article, body);
        return linesOf(await data.article.history(params.article));
      },
    });
    export const tell = job("article.tell", { runsAs: "robot", input: { article: id("article", { required: true }) },
      async run({ input, data }) { told.push(["job", linesOf(await data.article!.history(input.article))]); } });
    export const telling = route("POST /tell/:article", {
      params, writes: [], action: "article.tell", handle: async ({ params, later }) => later(tell, { article: params.article }),
    });
    export const look = defineHook("app.look", { on: "article.update", at: "before",
      async run(ctx, { input }: any) { told.push(["hook", linesOf(await ctx.data.article!.history(input.id))]); } });`,
};
const known = ["author", "visitor", "robot"];

test("(S) a route, a change, a job and a hook read the history, each with the rights that count there", async (t) => {
  const { database, workspace, send } = await started(t, undefined, {}, files);
  for (const [user, role] of [
    [ana, "author"],
    [tom, "visitor"],
  ] as const) {
    await addMember(database, workspace, { user, roles: [role], known });
  }
  const { json } = await send("POST", "/api/v1/articles", { as: ana, body: { text: "secret", stage: "draft" } });
  const article: string = json.id;
  const change = { headers: { "if-match": '"1"' }, body: { text: "clean", stage: "public" } };
  assert.equal((await send("PATCH", `/api/v1/articles/${article}`, { as: ana, ...change })).status, 200);
  const made = "1, article.create, member, text: null > secret, stage: null > draft";
  const published = "2, article.update, member, text: secret > clean, stage: draft > public";
  // What this change itself does is not there yet.
  const { json: before } = await send("POST", `/rewrite/${article}`, { as: ana, body: { text: "cleaner" } });
  assert.deepEqual(before, [published, made]);
  const { json: all } = await send("GET", `/past/${article}`, { as: ana });
  assert.deepEqual(all, ["3, article.rewrite, member, text: clean > cleaner", published, made]);

  // Tom may read an article once it is public, and not what it was before.
  assert.equal((await send("GET", `/api/v1/articles/${article}`, { as: tom })).status, 200);
  const refused = await send("GET", `/past/${article}`, { as: tom });
  assert.deepEqual(codeOf(refused), [403, "access.denied"]);
  assert.doesNotMatch(JSON.stringify(refused.json), /secret|draft/u);

  assert.equal((await send("POST", `/tell/${article}`, { as: ana })).status, 204);
  const told = async () => (await send("GET", "/told", { as: ana })).json;
  for (const end = Date.now() + 10_000; (await told()).length < 2; await pause(20)) {
    assert.ok(Date.now() < end, JSON.stringify(await told()));
  }
  assert.deepEqual(await told(), [
    ["hook", [made]],
    [
      "job",
      [
        "3, article.rewrite, member, text: clean > cleaner",
        "2, article.update, member, text: secret > clean",
        "1, article.create, member, text: null > secret",
      ],
    ],
  ]);
});

const settings = { APP__CORE__KEEP_HISTORY: "60 days", APP__CORE__KEEP_VALUES: "30 days" };
/** How many days ago each version was saved. */
const ages = [63, 61, 59, 31, 29];

test("(S) S-049 an old value and an old entry are in no answer once the days in the settings are over", async (t) => {
  const { database, workspace, send, sendRaw } = await started(t, undefined, settings, files);
  await addMember(database, workspace, { user: ana, roles: ["author"], known });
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
