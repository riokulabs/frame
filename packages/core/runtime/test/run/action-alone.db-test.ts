// An action asks everything in the transaction that saves it, over the one connection of that transaction.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { ana, kim, started } from "../support/app-with-rest.ts";

const files = {
  "schema/project.json": {
    ...{ format: 1, id: "col_project", name: "project", plural: "projects", scope: "workspace" },
    fields: [
      { id: "fld_project_name", name: "name", type: "string", required: true, personal: false },
      {
        id: "fld_project_part",
        name: "partOf",
        type: "relation",
        target: "project",
        inverse: "parts",
        personal: false,
      },
    ],
  },
  // Kim sees and changes only what is hers.
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const own = { where: ({ record, principal }) => record.createdBy.eq(principal.member) } as const;
    const verbs = ["read", "update", "delete", "restore"];
    export const lead = defineRole("lead", { grants: [allow("project.create"), allow("project.rename"),
      ...verbs.map((verb) => allow("project." + verb))] });
    export const guest = defineRole("guest", { grants: [allow("project.create"), allow("project.rename"),
      ...verbs.map((verb) => allow("project." + verb, own))] });`,
  "routes/rename.ts": `import { id, route, string } from "@unpublished/sdk";
    export const rename = route("POST /projects/:project/rename", {
      writes: ["project"], action: "project.rename",
      params: { project: id("project") }, query: { name: string({ required: true }) },
      async handle({ params, query, data }) {
        await data.project.update(params.project, { name: query.name });
        return ["renamed"];
      },
    });`,
};
const known = ["lead", "guest"];

test("(S) each kind of action goes through with a single connection, also five at once", async (t) => {
  const { send, database, workspace, output } = await started(
    t,
    undefined,
    { APP__CORE__DATABASE_CONNECTIONS: "1" },
    files,
  );
  await addMember(database, workspace, { user: ana, roles: ["lead"], known });
  const whole = async (name: string) => {
    const post = (path: string, body?: object, key?: string) =>
      send("POST", path, { as: ana, ...(body && { body }), ...(key && { headers: { "Idempotency-Key": key } }) });
    const first = await post("/api/v1/projects", { name }, name);
    const again = await post("/api/v1/projects", { name }, name);
    const { id } = first.json;
    const part = await post("/api/v1/projects", { name, partOf: id });
    const change = await send("PATCH", `/api/v1/projects/${id}`, {
      as: ana,
      headers: { "If-Match": '"1"' },
      body: { name: "b" },
    });
    const route = await post(`/projects/${id}/rename?name=c`);
    const gone = await send("DELETE", `/api/v1/projects/${part.json.id}`, { as: ana, headers: { "If-Match": '"1"' } });
    const wrong = await post("/api/v1/projects", { name, partOf: ana });
    assert.equal(again.json.id, id);
    return [first, again, part, change, route, gone, wrong].map(({ status }) => status);
  };
  const expected = [201, 201, 201, 200, 200, 200, 404];
  assert.deepEqual(await whole("alone"), expected, output.stderr);
  const names = ["a", "b", "c", "d", "e"];
  assert.deepEqual(
    await Promise.all(names.map(whole)),
    names.map(() => expected),
    output.stderr,
  );
});

test("(S) whoever names a record that they may not see does not wait for whoever holds it, and holds up nobody", async (t) => {
  const { send, database, workspace } = await started(t, undefined, {}, files);
  await addMember(database, workspace, { user: ana, roles: ["lead"], known });
  await addMember(database, workspace, { user: kim, roles: ["guest"], known });
  const { id } = (await send("POST", "/api/v1/projects", { as: ana, body: { name: "Harbor" } })).json;
  const ask = (as: string, method: string, version: string) =>
    send(method, `/api/v1/projects/${id}`, {
      ...{ as, headers: { "If-Match": `"${version}"` } },
      ...(method === "PATCH" && { body: { name: "Pier" } }),
    });
  const [isHeld, mayEnd] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const holding = database.transaction(workspace, async ({ lock }) => {
    await lock("project", [id]);
    isHeld.resolve();
    await mayEnd.promise;
  });
  await isHeld.promise;
  const heard: unknown[] = [];
  for (const [method, version] of [
    ["PATCH", "1"],
    ["PATCH", "9"],
    ["DELETE", "1"],
  ] as const) {
    heard.push((await ask(kim, method, version)).status);
  }
  // A database lets nobody wait for longer than 3 seconds, so a wait would have been noticed as another answer.
  const change = ask(ana, "PATCH", "1");
  mayEnd.resolve();
  await holding;
  assert.deepEqual([heard, (await change).status], [[404, 404, 404], 200]);
});
