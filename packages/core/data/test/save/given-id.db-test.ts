// RFC 24 rules 27 to 31 on a server: a new record whose ID the client chose can be sent twice, is saved once, and tells
// nothing about the records of others.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { RecordValues } from "@unpublished/contracts";
import { type Session, stored } from "@unpublished/database";
import { makeRecordStore } from "../../src/run/run.ts";
import { type Attempt, DataError } from "../../src/save/save.ts";
import { databaseFor, engine } from "../support/database.ts";
import { access, acme, ana, anaId, birch, catalog, idOf, member, model, now } from "./support/desk.ts";
import { everythingIn } from "./support/everything.ts";

interface Sent {
  readonly collection?: string;
  readonly roles?: readonly string[];
  readonly caller?: string;
  readonly at?: string;
  /** The action whose code makes it. Without one, the request itself named the action that creates. */
  readonly code?: string;
  readonly workspace?: string;
  /** Runs before the action ends. */
  readonly last?: () => Promise<unknown>;
}

const never = new AbortController().signal;
const id = idOf(500);
const help = { id, title: "Help" };
const saved = { id, version: 1, repeated: false };
const taken = {
  ...{ name: "Error", code: "data.conflict", fields: ["id"] },
  message: "This ID is taken. Give another one, or none.",
};

async function desk(t: TestContext) {
  const { database, tables } = await databaseFor(t, model);
  const store = makeRecordStore(database, { model, tables, access, catalog });
  let commits = 0;
  /** What `actions` does with one new record. */
  const send = (values: RecordValues, sent: Sent = {}) => {
    const { collection = "ticket", roles = ["writer"], caller = "member:1", at = now, code, last } = sent;
    commits += 1;
    const [commit, action] = [idOf(commits), code ?? `${collection}.create`];
    const work = async ({ begin }: Attempt) => {
      const head = { id: commit, now: at, newId: () => assert.fail("a new ID"), action, cause: "request" } as const;
      const save = begin({ ...head, caller, member: anaId });
      const asked = code === undefined ? ({ asked: true } as const) : {};
      const part = save.part({ name: action, by: ana, ...asked }, [member(...roles)]);
      const made = await part.data(collection).create(values);
      await last?.();
      if (!part.repeated) {
        await save.end([]);
      }
      return { ...made, repeated: part.repeated };
    };
    return store.attempt(sent.workspace ?? acme, work, never);
  };
  const write = (work: (session: Session) => Promise<unknown>) => database.transaction(acme, work);
  return { store, send, write, everything: () => everythingIn(database, tables) };
}

test(`${engine}: the same new record sent again counts as done, has its version of now, and saves nothing`, async (t) => {
  const { send, write, everything } = await desk(t);
  assert.deepEqual(await send(help), saved);
  await write(({ build, run }) =>
    run(build.updateTable("ticket").set({ version: 3, title: "Other" }).where("workspace_id", "=", acme)),
  );
  const before = await everything();
  assert.deepEqual([before.ticket?.length, before.sys_made?.length, before.sys_commit?.length], [1, 1, 1]);
  assert.deepEqual(await send(help), { id, version: 3, repeated: true });
  assert.deepEqual(await everything(), before);
});

test(`${engine}: (S) for everybody else and everything else a taken ID gives one and the same answer`, async (t) => {
  const { send, write, everything } = await desk(t);
  const [other, gone, support] = [idOf(501), idOf(502), idOf(503)];
  await send(help);
  await send({ id: other, name: "Kim" }, { collection: "customer" });
  await send({ id: gone, title: "Gone" });
  await write(({ build, run }) =>
    run(build.deleteFrom("ticket").where("workspace_id", "=", acme).where("id", "=", gone)),
  );
  await send({ id: support, title: "Help", team: "support" }, { roles: ["of-support"] });
  const before = await everything();
  const cases: Record<string, [RecordValues, Sent?]> = {
    "another content": [{ ...help, title: "Other" }],
    "a value more": [{ ...help, priority: "normal" }],
    "somebody else": [help, { caller: "member:2" }],
    "a record of another collection": [{ ...help, id: other }],
    "a deleted record": [{ id: gone, title: "Gone" }],
    "who may not read it any more": [{ id: support, title: "Help", team: "support" }, { roles: ["of-support"] }],
    "an action from code": [help, { code: "ticket.import" }],
    "a called action": [help, { code: "ticket.create" }],
  };
  for (const [name, [values, sent]] of Object.entries(cases)) {
    await assert.rejects(send(values, sent), { ...taken, current: undefined }, name);
    assert.deepEqual(await everything(), before, name);
  }
});

/** Members whom nobody of these may read. */
const asMembers =
  (...members: readonly { readonly id: string; readonly state?: string }[]) =>
  ({ build, run, workspaceId }: Session) =>
    run(
      build.insertInto("sys_member").values(
        members.map(({ id: own, state = "active" }) => ({
          ...{ workspace_id: workspaceId, id: own, version: 1, edit_version: 1, user_id: null, kind: "person", state },
          ...{ created_at: stored("datetime", now), updated_at: stored("datetime", now) },
        })),
      ),
    );

test(`${engine}: (S) the ID of a member is as taken as that of a record, also of one who was removed`, async (t) => {
  const { send, write, everything } = await desk(t);
  const [left, record] = [idOf(501), idOf(502)];
  await write(asMembers({ id }, { id: left, state: "removed" }));
  await send({ id: record, name: "Kim" }, { collection: "customer" });
  const before = await everything();
  for (const own of [id, left, record]) {
    // Twice, because it never counts as made before. Then by the code of an action.
    for (const sent of [{}, {}, { code: "ticket.import" }]) {
      await assert.rejects(send({ ...help, id: own }, sent), { ...taken, current: undefined });
    }
  }
  assert.deepEqual(await everything(), before);
  assert.deepEqual(await send(help, { workspace: birch }), saved);
});

test(`${engine}: (S) an ID that another workspace uses is free, and so is a unique value`, async (t) => {
  const { send, everything } = await desk(t);
  const values = { ...help, reference: "A-1" };
  assert.deepEqual(await send(values, { workspace: birch }), saved);
  assert.deepEqual(await send(values), saved);
  assert.equal((await everything()).ticket?.length, 2);
});

test(`${engine}: rule 29: a repeat counts for 30 days, and rule 60: never by a form that is not known`, async (t) => {
  const { send, write } = await desk(t);
  await send(help);
  assert.deepEqual(await send(help, { at: "2027-01-22T10:00:00.122Z" }), { ...saved, repeated: true });
  await assert.rejects(send(help, { at: "2027-01-22T10:00:00.123Z" }), taken);
  await write(({ build, run }) => run(build.updateTable("sys_made").set({ form: 2 }).where("workspace_id", "=", acme)));
  await assert.rejects(send(help), taken);
});

test(`${engine}: a repeat counts as done, also when what it points to is out of reach by now`, async (t) => {
  const { send, write } = await desk(t);
  const [customer, roles] = [idOf(501), ["tasker-in-north", "task-editor-in-north"]];
  await send({ id: customer, name: "Kim" }, { collection: "customer" });
  const move = (region: string) =>
    write(({ build, run }) => run(build.updateTable("customer").set({ region }).where("workspace_id", "=", acme)));
  await move("north");
  const task = [
    { id, title: "Call", customer },
    { collection: "task", roles },
  ] as const;
  assert.deepEqual(await send(...task), saved);
  await move("south");
  assert.deepEqual(await send(...task), { ...saved, repeated: true });
  await assert.rejects(send({ ...task[0], id: idOf(502) }, task[1]), { code: "data.not_found" });
});

test(`${engine}: rule 31: of the same record sent twice at once, one is saved and the other counts as done`, async (t) => {
  const { send, everything } = await desk(t);
  const answers = await Promise.all([send(help), send(help)]);
  assert.deepEqual(answers.map(({ repeated }) => repeated).toSorted(), [false, true]);
  const { ticket, sys_commit, sys_made } = await everything();
  assert.deepEqual([ticket?.length, sys_commit?.length, sys_made?.length], [1, 1, 1]);
  const others = [{ title: "One" }, { title: "Two" }].map((values) => send({ ...values, id: idOf(501) }));
  const codes = (await Promise.allSettled(others)).map((one) =>
    one.status === "fulfilled" ? "saved" : one.reason.code,
  );
  assert.deepEqual(codes.toSorted(), ["data.conflict", "saved"]);
});

// It takes 2 seconds, because the database waits as long as that.
test(`${engine}: rule 31: while somebody else is still saving the ID, nothing is saved, whatever the code does`, async (t) => {
  const { store, send, everything } = await desk(t);
  const [isMade, isOver] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const last = () => {
    isMade.resolve();
    return isOver.promise;
  };
  const first = send(help, { last });
  await Promise.race([isMade.promise, first]);
  const heard: unknown[] = [];
  const careless = async ({ begin }: Attempt) => {
    const head = { id: idOf(9), now, newId: () => idOf(10), action: "ticket.import", cause: "request" } as const;
    const save = begin({ ...head, caller: "member:2", member: anaId });
    const tickets = save.part({ name: "ticket.import", by: ana }, [member("writer")]).data("ticket");
    await tickets.create(help).catch((error) => heard.push(error));
    return "all is well";
  };
  const second = store.attempt(acme, careless, never).finally(isOver.resolve);
  await assert.rejects(second, { name: "DatabaseError", code: "database.conflict" });
  assert.deepEqual([heard.length, heard[0] instanceof DataError], [1, false]);
  assert.deepEqual(await first, saved);
  assert.equal((await everything()).ticket?.length, 1);
});
