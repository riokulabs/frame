// A page listens to an app that runs, and another server of the same app saves.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { ana, kim, started, tom } from "../support/app-with-rest.ts";
import { changeOf, listen, messagesOf, type Page, ready, until } from "./support/page.ts";

const field = (name: string, more: object = {}) => ({
  ...{ id: `fld_${name}`, name, type: "string", required: false, personal: false },
  ...more,
});
const collection = (name: string, ...fields: readonly object[]) => ({
  ...{ format: 1, id: `col_${name}`, name, plural: `${name}s`, scope: "workspace" },
  fields,
});
const verbs = ["create", "read", "update", "delete", "restore"];
const files = {
  "schema/project.json": collection("project", field("title")),
  "schema/invoice.json": collection(
    "invoice",
    ...[field("name"), field("margin"), field("project", { type: "relation", target: "project" })],
  ),
  // Ana does everything, Tom does not see the margin, and Kim reads no invoice.
  "access/roles.ts": `import { allow, defineRole, except } from "@unpublished/sdk";
    const all = (name: string) => ${JSON.stringify(verbs)}.map((verb) => allow(name + "." + verb));
    export const lead = defineRole("lead", { grants: [...all("project"), ...all("invoice")] });
    export const worker = defineRole("worker", { grants: [allow("project.read"), allow("invoice.read", { fields: except("margin") })] });
    export const guest = defineRole("guest", { grants: [allow("project.read")] });`,
  "routes/live.ts": `import { id, route } from "@unpublished/sdk";
    export const invoices = route("GET /projects/:project/live", {
      params: { project: id("project") },
      handle: ({ params, data }) => data.invoice!.changes({ where: { project: params.project } }),
    });`,
};
const roles = { [ana]: "lead", [tom]: "worker", [kim]: "guest" };

const asked = (as: string) => ({ Authorization: `Bearer ${as}` });

test("S-108.6: a page hears of an invoice that another server saved, and never of a value", async (t) => {
  const { send, database, workspace, port, output } = await started(t, undefined, {}, files);
  for (const [user, role] of Object.entries(roles)) {
    await addMember(database, workspace, { user, roles: [role], known: Object.values(roles) });
  }
  const make = async (name: string, body: object) =>
    (await send("POST", `/api/v1/${name}s`, { as: ana, body })).json as { readonly id: string };
  const [project, other] = [await make("project", { title: "Harbor" }), await make("project", { title: "Bridge" })];
  const path = `/projects/${project.id}/live`;

  const page = await listen(t, port, path, asked(ana));
  assert.equal(page.status, 200, output.stderr.slice(-1500));
  assert.deepEqual(
    [page.headers["content-type"], page.headers["cache-control"], page.headers["x-accel-buffering"]],
    ["text/event-stream; charset=utf-8", "no-store", "no"],
  );
  await until(
    () => page.heard.text.includes("ready"),
    () => page.heard,
  );
  assert.match(page.heard.text, /^retry: [1-5]\d{3}\n\nevent: ready\ndata: \{"gone":false\}\n\n$/u);

  await make("invoice", { name: "elsewhere", project: other.id });
  const { id } = await make("invoice", { name: "Zq7vNp2x8RwLk4Hs", project: project.id });
  await until(
    () => page.heard.text.includes("change"),
    () => page.heard,
  );
  assert.deepEqual(messagesOf(page), [ready, changeOf(id)]);
  assert.ok(!page.heard.text.includes("Zq7"));

  const refused = await listen(t, port, path, asked(kim));
  assert.equal(refused.status, 403);
});

test("open pages hold no connection, take their places, and leave nothing behind", async (t) => {
  const few = { APP__CORE__DATABASE_CONNECTIONS: "1", APP__CORE__REQUESTS_AT_ONCE: "10" };
  const { send, database, workspace, port, output } = await started(t, undefined, few, files);
  await addMember(database, workspace, { user: ana, roles: ["lead"], known: Object.values(roles) });
  const { json: project } = await send("POST", "/api/v1/projects", { as: ana, body: { title: "Harbor" } });
  const path = `/projects/${project.id}/live`;

  const head = await send("HEAD", path, { as: ana });
  assert.deepEqual(
    [head.status, head.headers["content-type"], head.body],
    [200, "text/event-stream; charset=utf-8", ""],
  );
  // 100 places for streams, with 10 for requests. All of them can be taken again after they were given back.
  for (let round = 0; round < 3; round += 1) {
    const pages: Page[] = [];
    while (pages.length < 100) {
      pages.push(...(await Promise.all(Array.from({ length: 10 }, () => listenAgain(t, port, path)))));
    }
    const tooMany = await listen(t, port, path, asked(ana));
    assert.equal(tooMany.status, 503);
    const { json: made } = await send("POST", "/api/v1/invoices", {
      as: ana,
      body: { name: "a", project: project.id },
    });
    await until(
      () => pages.every(({ heard }) => heard.text.includes(made.id)),
      () => pages.map(({ heard }) => heard.text),
    );
    pages.forEach(({ leave }) => void leave());
  }
  assert.doesNotMatch(output.stderr, /unexpected|look_failed/u);
});
/** Right after others have left, their places can still be taken for a moment. */
async function listenAgain(t: TestContext, port: number, path: string, tries = 100): Promise<Page> {
  const page = await listen(t, port, path, asked(ana));
  if (page.status !== 200 && tries > 0) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    return listenAgain(t, port, path, tries - 1);
  }
  assert.equal(page.status, 200);
  return page;
}
