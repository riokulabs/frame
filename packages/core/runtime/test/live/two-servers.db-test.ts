// What one server saves is noticed by another one. The app runs in a process of its own, and the watcher in this one.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { changesSince, type Database, newIdAt, openDatabase, type SavedChange, stored } from "@unpublished/database";
import { makeWatcher } from "../../src/live/live.ts";
import { ana, started } from "../support/app-with-rest.ts";
import { atEnd } from "../support/at-end.ts";
import { setup } from "../support/watched-server.ts";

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

test("RFC 68: a save that is open when somebody begins to listen is told, also while the only connection is in use", async (t) => {
  const { name, workspace } = await started(t, undefined, {}, files);
  const [database, other] = await Promise.all([
    openDatabase({ ...setup, name, max: 1 }),
    openDatabase({ ...setup, name, max: 1 }),
  ]);
  atEnd(t, () => Promise.all([database.close(), other.close()]).then(() => {}));
  const { heard, listen, until } = watcherOn(t, database);
  const [isWritten, mayEnd] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const record = newIdAt(new Date());
  const save = other.transaction(workspace, async ({ build, run }) => {
    const now = new Date();
    const at = stored("datetime", now.toISOString());
    const place = { workspace_id: workspace, record, version: 1, at, commit: newIdAt(now), part: 0 };
    const what = { collection: "app.col_project", kind: "create", fields: stored("json", {}) };
    await run(build.insertInto("sys_change").values({ ...place, ...what }));
    isWritten.resolve();
    await mayEnd.promise;
  });
  await isWritten.promise;
  await listen(workspace);
  const inUse = Promise.withResolvers<void>();
  const using = database.read(workspace, () => inUse.promise);
  mayEnd.resolve();
  await save;
  await until(1);
  assert.equal(heard[0]?.change.record, record);
  inUse.resolve();
  await using;
});
