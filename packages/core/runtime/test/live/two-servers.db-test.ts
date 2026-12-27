// What one server saves is noticed by another one. The app runs in a process of its own, and the watcher in this one.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { changesSince, type Database, type SavedChange } from "@unpublished/database";
import { makeWatcher } from "../../src/live/live.ts";
import { ana, started } from "../support/app-with-rest.ts";

const marked = "Zq7vNp2x8RwLk4Hs";
const collection = {
  ...{ format: 1, id: "col_project", name: "project", plural: "projects", scope: "workspace" },
  fields: ["name", "note"].map((name) => ({
    id: `fld_${name}`,
    name,
    type: "string",
    required: false,
    personal: false,
  })),
};
const files = {
  "schema/project.json": collection,
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    export const lead = defineRole("lead", { grants: ["create", "read", "update", "delete", "restore"].map((verb) =>
      allow("project." + verb)) });`,
};

function watcherOn(t: TestContext, database: Database) {
  const heard: { readonly at: number; readonly change: SavedChange }[] = [];
  const failures: unknown[] = [];
  const watcher = makeWatcher({
    ask: (asked, signal) => changesSince(database, asked, signal),
    clock: { ready: () => undefined, now: () => new Date() },
    onFailure: (error) => failures.push(error),
  });
  t.after(() => watcher.stop());
  return {
    heard,
    failures,
    listen: (workspace: string) =>
      watcher.listen(
        workspace,
        (changes) => changes !== "missed" && heard.push(...changes.map((change) => ({ at: Date.now(), change }))),
      ),
    async until(count: number) {
      const limit = Date.now() + 20_000;
      while (heard.length < count && Date.now() < limit) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.deepEqual([heard.length, failures], [count, []]);
    },
  };
}

test("RFC 68: whatever one server saves, another one knows within two seconds, and no value of it", async (t) => {
  const { send, database, workspace } = await started(t, undefined, {}, files);
  await addMember(database, workspace, { user: ana, roles: ["lead"], known: ["lead"] });
  const { heard, listen, until } = watcherOn(t, database);
  await listen(workspace);
  const ends: number[] = [];
  const saved = async (...given: Parameters<typeof send>) => {
    const { status, json } = await send(...given);
    assert.ok(status !== undefined && status < 300, JSON.stringify(json));
    ends.push(Date.now());
    await until(ends.length);
    return json;
  };
  const { id } = await saved("POST", "/api/v1/projects", { as: ana, body: { name: marked } });
  const path = `/api/v1/projects/${id}`;
  await saved("PATCH", path, { as: ana, body: { note: marked }, headers: { "If-Match": '"1"' } });
  await saved("DELETE", path, { as: ana });
  await saved("POST", `${path}/restore`, { as: ana });

  assert.ok(!JSON.stringify(heard).includes(marked));
  const about = { workspaceId: workspace, collection: "app.col_project", record: id };
  assert.deepEqual(
    heard.map(({ change: { commit: _, savedAt: __, ...change } }) => change),
    [
      { ...about, version: 1, kind: "create", fields: ["app.fld_name"] },
      { ...about, version: 2, kind: "update", fields: ["app.fld_note"] },
      { ...about, version: 3, kind: "delete", fields: [] },
      { ...about, version: 4, kind: "restore", fields: [] },
    ],
  );
  for (const [index, { at }] of heard.entries()) {
    assert.ok(at - (ends[index] ?? 0) < 2000, `the change ${index} came after ${at - (ends[index] ?? 0)} ms`);
  }
});
