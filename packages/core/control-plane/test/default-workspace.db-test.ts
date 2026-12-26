// The one workspace of an app with a single customer (RFC 35 rules 6 to 8, 10 and 15).
import assert from "node:assert/strict";
import { type ChildProcess, fork } from "node:child_process";
import { once } from "node:events";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { type Directory, makeTestDatabase, openDirectory } from "@unpublished/database";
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

test(`${engine}: rule 7: a request that names no workspace finds this one`, async (t) => {
  const { directory } = await open(t);
  const id = await makeDefaultWorkspace(directory, "one", noTimes);
  const { find, placeOf } = makeFinder({ directory, workspaces: "one", now: () => 0 });
  assert.deepEqual(await find("only"), { id, name: "default", isolated: false, state: "active" });
  assert.deepEqual(await placeOf(String(id), false), { epoch: 1 });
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

test(`${engine}: rule 8: with many workspaces, a start makes none`, async (t) => {
  const { directory } = await open(t);
  assert.equal(await makeDefaultWorkspace(directory, "many", noTimes), undefined);
  assert.deepEqual(await directory.list(), []);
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

test(`${engine}: rule 6: ten processes that start at once make one workspace, and all have its ID`, async (t) => {
  const { options, tables } = await openDesk(t);
  const needed = ["sys_directory", "sys_directory_home", "sys_workspace", "sys_schedule", "sys_plan", "sys_plan_now"];
  const own = tables.filter(({ name }) => needed.includes(name));
  const file = fileURLToPath(new URL("support/starting-app.ts", import.meta.url));
  const processes = Array.from({ length: 10 }, () => fork(file));
  t.after(() => {
    for (const one of processes) {
      one.disconnect();
    }
  });
  /** Tells all of them at the same moment, and gives what each one answers. */
  const tell = (message: object | string) =>
    Promise.all(
      processes.map(async (one: ChildProcess) => {
        const answer = once(one, "message");
        one.send(message);
        return (await answer)[0];
      }),
    );
  for (let round = 1; round <= 50; round += 1) {
    const { name, remove } = await makeTestDatabase(options, own);
    try {
      assert.deepEqual(new Set(await tell({ open: name })), new Set(["open"]));
      const answers = await tell("start");
      const directory = await openDirectory({ ...options, name });
      const list = await directory.list().finally(directory.close);
      assert.equal(list.length, 1, `round ${round}`);
      assert.deepEqual(answers, Array(10).fill({ id: list[0]?.id }), `round ${round}`);
    } finally {
      await remove();
    }
  }
});
