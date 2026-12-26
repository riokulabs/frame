// A member of a test has always just signed in, so they give roles and make tokens (RFC 66 rule 6).
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { testApp } from "@unpublished/testing";
import { folderWith, packages } from "../support/folder.ts";

const rest = join(packages, "plugins/edge-rest");
const files = {
  "package.json": { type: "module" },
  "app.config.json": { app: "shop", plugins: ["@unpublished/edge-rest"] },
  "schema/invoice.json": {
    ...{ format: 1, id: "col_invoice", name: "invoice", plural: "invoices", scope: "workspace" },
    fields: [{ id: "fld_note", name: "note", type: "string", max: 40, required: true, personal: false }],
  },
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    export const accountant = defineRole("accountant", { grants: ["invoice.read", "invoice.create", "core.token.create"].map((right) => allow(right)) });
    export const guest = defineRole("guest", { grants: [] });`,
  "routes/invoices.ts": `import { route } from "@unpublished/sdk";
    export const all = route("GET /invoices", { handle: async ({ data }) => ({ count: await (data as any).invoice.count() }) });`,
  // An app finds its plugins below its own folder.
  ...Object.fromEntries(
    ["package.json", "plugin.manifest.json", ...globSync("dist/**/*.js", { cwd: rest })].map((file) => [
      `node_modules/@unpublished/edge-rest/${file}`,
      readFileSync(join(rest, file), "utf8"),
    ]),
  ),
};
const json = async (answer: Response) => [answer.status, await answer.json()] as const;

test("(S) RFC 66 rule 6: a member gives a role and makes a token, whatever the clock of the test says, and only with the right", async () => {
  const app = await testApp(await folderWith(files));
  const { member, stranger } = await app.workspace();
  const ana = await member({ roles: ["owner", "accountant"] });
  const tom = await member({ roles: ["guest"] });
  await ana.run("invoice.create", { note: "One" });
  const core = "/api/v1/core";

  for (const year of ["2020", "2090"]) {
    app.clock.set(`${year}-01-05T09:00:00.000Z`);
    const { secret } = await ana.run("core.token.create", { name: "shop", scope: "read" });
    const [status, made] = await json(
      await ana.post(`${core}/token/create`, { body: { name: "till", scope: "everything" } }),
    );
    assert.equal(status, 201);
    for (const text of [secret, (made as { secret: string }).secret]) {
      const headers = { authorization: `Bearer ${text}` };
      assert.deepEqual(await json(await stranger.get("/invoices", { headers })), [200, { count: 1 }], year);
      const [refused, { code }] = (await json(
        await stranger.post(`${core}/token/create`, { body: { name: "more", scope: "read" }, headers }),
      )) as [number, { code: string }];
      assert.deepEqual([refused, code], [403, "access.person_only"], year);
    }
  }

  await assert.rejects(tom.run("core.token.create", { name: "mine", scope: "read" }), { code: "access.denied" });
  assert.deepEqual(await ana.run("core.role.give", { member: tom.member, role: "accountant" }), { changed: true });
  await tom.run("core.token.create", { name: "mine", scope: "read" });
  const owner = { member: tom.member, role: "owner" };
  assert.deepEqual(await json(await ana.post(`${core}/role/give`, { body: owner })), [200, { changed: true }]);
});
