// A page listens to an app that runs, and another server of the same app saves.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { ana, kim, started, tom } from "../support/app-with-rest.ts";
import { changeOf, listen, messagesOf, ready, until } from "./support/page.ts";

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
