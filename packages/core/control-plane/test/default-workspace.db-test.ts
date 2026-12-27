// The one workspace of an app with a single customer (RFC 35 rules 6 to 8, 10 and 15).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Directory, openDirectory } from "@unpublished/database";
import { ListElsewhereError, makeDefaultWorkspace } from "../src/default-workspace.ts";
import { makeFinder } from "../src/find.ts";
import { engine, openDesk } from "./support/database.ts";
import { noTimes } from "./support/no-schedules.ts";

const version7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const acme = "019b0000-0000-7000-8000-0000000000aa";

async function open(t: TestContext) {
  const { database, options, closing } = await openDesk(t);
  const opened = async () => {
    const directory = await openDirectory(options);
    closing.push(directory.close);
    return directory;
  };
  const localRows = (workspace: string) =>
    database.read(workspace, async (session) => {
      const query = session.build
        .selectFrom("sys_workspace")
        .select(["workspace_id", "state", "epoch", "home"])
        .where("workspace_id", "=", workspace);
      const rows = await session.rows(query, { workspace_id: "id", state: "text", epoch: "integer", home: "text" });
      return rows.map((row) => ({ ...row, epoch: Number(row.epoch) }));
    });
  return { database, opened, directory: await opened(), localRows };
}
/** What a start that finds its workspace may do. */
const onlyReads = ({ find }: Directory) => ({ find, addOnly: () => assert.fail("Something was written.") });

test(`${engine}: rule 6: the first start makes the workspace with its local row, and the next ones write nothing`, async (t) => {
  const { directory, localRows } = await open(t);
  const id = await makeDefaultWorkspace(directory, "one", noTimes);
  assert.match(String(id), version7);
  const list = [{ id, name: "default", state: "active", epoch: 1 }];
  const local = [{ workspace_id: id, state: "active", epoch: 1, home: null }];
  assert.deepEqual([await directory.list(), await localRows(String(id))], [list, local]);
  assert.equal(await makeDefaultWorkspace(onlyReads(directory), "one", noTimes), id);
  assert.deepEqual([await directory.list(), await localRows(String(id))], [list, local]);
});

test(`${engine}: (S) an app whose workspace lies on a server that this release does not know does not start, and writes nothing`, async (t) => {
  const { directory } = await open(t);
  await makeDefaultWorkspace(directory, "one", noTimes);
  const moved: Pick<Directory, "find" | "addOnly"> = {
    ...onlyReads(directory),
    async find(by) {
      const row = await directory.find(by);
      return row && { ...row, placement: "eu-2" };
    },
  };
  await assert.rejects(makeDefaultWorkspace(moved, "one", noTimes), { code: "workspace.unavailable" });
  const { find } = makeFinder({ directory: { ...directory, ...moved }, workspaces: "one", now: () => 0 });
  await assert.rejects(find("only"), { code: "workspace.unavailable" });
});

test(`${engine}: rule 10: an app that had many workspaces before gets no second default`, async (t) => {
  const { database, directory, localRows } = await open(t);
  await database.transaction(acme, ({ build, run }) =>
    run(build.insertInto("sys_workspace").values({ workspace_id: acme, state: "active", epoch: 1 })),
  );
  for (const _start of [1, 2]) {
    await assert.rejects(makeDefaultWorkspace(directory, "one", noTimes), (error) => {
      assert.ok(error instanceof ListElsewhereError);
      assert.equal(error.code, "workspace.list_elsewhere");
      return true;
    });
  }
  assert.deepEqual(await directory.list(), []);
  assert.equal((await localRows(acme)).length, 1);
});

test(`${engine}: rule 6: while the server is away, a start fails and makes no second workspace`, async (t) => {
  const { directory, opened } = await open(t);
  const gone = await opened();
  await gone.close();
  await assert.rejects(makeDefaultWorkspace(gone, "one", noTimes), { code: "database.unavailable" });
  // It goes away between the look and the writing.
  const going = { find: directory.find, addOnly: gone.addOnly };
  await assert.rejects(makeDefaultWorkspace(going, "one", noTimes), { code: "database.unavailable" });
  assert.deepEqual(await directory.list(), []);
  const id = await makeDefaultWorkspace(directory, "one", noTimes);
  await assert.rejects(makeDefaultWorkspace(gone, "one", noTimes), { code: "database.unavailable" });
  assert.deepEqual(
    (await directory.list()).map((row) => row.id),
    [id],
  );
});

test(`${engine}: ten starts at the same moment make one workspace, and all have its ID`, async (t) => {
  for (let round = 0; round < 3; round += 1) {
    const { directory, opened } = await open(t);
    const starts = await Promise.all(Array.from({ length: 10 }, opened));
    const ids = await Promise.all(starts.map((one) => makeDefaultWorkspace(one, "one", noTimes)));
    const list = await directory.list();
    assert.equal(list.length, 1);
    assert.deepEqual(ids, Array(10).fill(list[0]?.id));
  }
});
