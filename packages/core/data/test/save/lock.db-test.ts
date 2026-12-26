// RFC 24 rules 1 to 4 and RFC 23 rule 6: the records of an action are locked in one order before anything of them is read.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { openDatabase, type Session } from "@unpublished/database";
import { DataError } from "../../src/save/save.ts";
import { databaseFor, engine } from "../support/database.ts";
import { type Acting, acme, begun, birch, idOf, member, model, system } from "./support/desk.ts";

const [first, second, kim] = [idOf(1), idOf(2), idOf(3)];
const worker = [member("worker")];
type Named = Parameters<ReturnType<typeof begun>["save"]["load"]>[0];
const ticket = (id = first, readers = worker) => ({ collection: "ticket", id, readers });
const customer = { collection: "customer", id: kim, readers: worker };
/** The target of an action from code. */
const target = (askers = worker, { id = first, readers = askers, name = "ticket.close" } = {}) => [
  { ...ticket(id, readers), action: { name, askers } },
];
const does = (action: string, bearers = worker): Acting => ({ bearers, head: { action }, part: { name: action } });

/** Two tickets, of which the first is for the customer Kim. In the other workspace, there is one with the ID 9. */
async function desk(t: TestContext) {
  const { database, tables, options } = await databaseFor(t, model);
  const elsewhere = await openDatabase(options);
  t.after(() => elsewhere.close(AbortSignal.timeout(2000)));
  const add = (workspace: string, id: string, title: string) =>
    database.transaction(workspace, (session) => begun(session, tables).create({ id, title, team: "support" }));
  await add(acme, first, "first");
  await add(acme, second, "second");
  await add(birch, idOf(9), "theirs");
  await database.transaction(acme, async (session) => {
    await begun(session, tables).create({ id: kim, name: "Kim" }, "customer");
    await session.run(changeOf(session, first, { customer_id: kim }));
  });
  /** Runs one action in a transaction of its own. `on` sees each lock before it is sent. */
  const act = <T>(
    acting: Acting,
    work: (action: ReturnType<typeof begun>, session: Session) => Promise<T>,
    lock: (session: Session) => Session["lock"] = (session) => session.lock,
  ) =>
    database.transaction(acme, (session) => work(begun({ ...session, lock: lock(session) }, tables, acting), session));
  const load = (named: Named, acting = does("ticket.close")) => act(acting, ({ save }) => save.load(named));
  /** What somebody else does meanwhile, from another process: a call inside that of an action would be part of it. */
  const change = (id: string, values: object, workspace = acme) =>
    elsewhere.transaction(workspace, (session) => session.run(changeOf(session, id, values)));
  return { database, elsewhere, tables, act, load, change };
}
const changeOf = ({ build, workspaceId }: Session, id: string, values: object) =>
  build.updateTable("ticket").set(values).where("workspace_id", "=", workspaceId).where("id", "=", id);

/** Whether it is still waiting after a time in which nothing else would. */
const isWaiting = (call: Promise<unknown>) => Promise.race([call.then(() => false), sleep(250, true)]);
const refusedWith =
  (code: string, message: string, fields: readonly string[] = []) =>
  (error: unknown) => {
    assert.ok(error instanceof DataError, String(error));
    assert.deepEqual([error.code, error.message, error.fields], [code, message, fields]);
    return true;
  };
const notFound = refusedWith("data.not_found", "There is no such record.");
const denied = refusedWith("access.denied", "You may not do this.");

test(`${engine}: rule 2: two actions that name the same records in opposite order do not collide`, async (t) => {
  const { act } = await desk(t);
  let tries = 0;
  const tables: [string[], string[]] = [[], []];
  const begins = [Promise.withResolvers<void>(), Promise.withResolvers<void>()] as const;
  const locked = [Promise.withResolvers<void>(), Promise.withResolvers<void>()] as const;
  const run = (own: 0 | 1, named: Named) =>
    act(
      does("ticket.pass"),
      async ({ save }) => {
        tries += 1;
        begins[own].resolve();
        await begins[own === 0 ? 1 : 0].promise;
        await save.load(named);
      },
      (session) => async (table, ids) => {
        tables[own].push(table);
        const there = await session.lock(table, ids);
        // Each holds its first lock until the other has one too. In one order, the other cannot get any.
        locked[own].resolve();
        await Promise.race([locked[own === 0 ? 1 : 0].promise, sleep(250)]);
        return there;
      },
    );
  await Promise.all([run(0, [ticket(), customer, ticket(second)]), run(1, [customer, ticket(second), ticket()])]);
  assert.equal(tries, 2);
  assert.deepEqual(tables, [
    ["customer", "ticket"],
    ["customer", "ticket"],
  ]);
});

test(`${engine}: rule 1: what an action changes is locked, also through one that it calls, and nothing else`, async (t) => {
  const { act, change } = await desk(t);
  for (const [action, waits] of [
    ["ticket.close", true],
    ["ticket.escalate", true],
    ["ticket.watch", false],
  ] as const) {
    const title = action.slice(-6);
    const { call, seen } = await act(does(action), async ({ save, data }) => {
      await save.load([ticket()]);
      const other = change(first, { title });
      assert.equal(await isWaiting(other), waits, action);
      return { call: { other }, seen: (await data("ticket").get(first)).title };
    });
    // Without a lock, it was only read again, and the new value counts.
    assert.equal(seen === title, !waits, action);
    await call.other;
  }
});

test(`${engine}: rules 3 and 4: what somebody saved while this waited counts, and a deleted record is not there`, async (t) => {
  const { database, act } = await desk(t);
  const waitFor = async (meanwhile: (session: Session) => Promise<unknown>) => {
    const reads = act(does("ticket.close"), async ({ save, data }) => {
      await holds.promise;
      await save.load([ticket()]);
      return (await data("ticket").get(first)).title;
    });
    const holds = Promise.withResolvers<void>();
    reads.catch(() => {});
    await database.transaction(acme, async (session) => {
      await meanwhile(session);
      holds.resolve();
      assert.equal(await isWaiting(reads), true);
    });
    return reads;
  };
  assert.equal(await waitFor((session) => session.run(changeOf(session, first, { title: "new" }))), "new");
  const gone = waitFor(({ build, run }) =>
    run(build.deleteFrom("ticket").where("workspace_id", "=", acme).where("id", "=", first)),
  );
  await assert.rejects(gone, notFound);
});

test(`${engine}: a record that is named twice is locked once, and one of another workspace not at all`, async (t) => {
  const { act, load, change } = await desk(t);
  const locks: unknown[] = [];
  await act(
    does("ticket.close"),
    async ({ save, data }) => {
      await save.load([...target(), ticket()]);
      await data("ticket").get(first, { lock: true });
    },
    (session) => (table, ids) => {
      locks.push([table, ids]);
      return session.lock(table, ids);
    },
  );
  assert.deepEqual(locks, [["ticket", [first]]]);
  for (const id of [idOf(9), idOf(8)]) {
    await act(does("ticket.close"), async ({ save }) => {
      await assert.rejects(save.load([ticket(id)]), notFound);
      assert.equal(await isWaiting(change(id, { title: "free" }, birch)), false);
    });
  }
  await assert.rejects(load([ticket(), ticket(idOf(8))]), notFound);
});

test(`${engine}: \`get\` with \`lock\` keeps others out until the action ends`, async (t) => {
  const { act, change } = await desk(t);
  const { other } = await act(does("ticket.watch"), async ({ data }) => {
    await data("ticket").get(second, { lock: true });
    const call = change(second, { title: "late" });
    assert.equal(await isWaiting(call), true);
    return { other: call };
  });
  assert.equal(await other, 1);
});

test(`${engine}: \`get\` with \`lock\` and \`include\` gives the customer that the ticket has once it is locked`, async (t) => {
  const { database, elsewhere, tables, act } = await desk(t);
  const mia = idOf(4);
  await database.transaction(acme, (session) => begun(session, tables).create({ id: mia, name: "Mia" }, "customer"));
  const [isChanged, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const held = elsewhere.transaction(acme, async (session) => {
    await session.run(changeOf(session, first, { customer_id: mia }));
    isChanged.resolve();
    await goOn.promise;
  });
  await isChanged.promise;
  const include = { customer: { select: ["name"] } };
  const read = act(does("ticket.watch"), ({ data }) => data("ticket").get(first, { lock: true, include }));
  assert.equal(await isWaiting(read), true);
  goOn.resolve();
  await held;
  assert.deepEqual((await read)["customer"], { id: mia, version: 1, name: "Mia" });
});

test(`${engine}: \`get\` gives the fields that all of them may read, and throws for the name of another one`, async (t) => {
  const { act } = await desk(t);
  const both = [member("worker"), member("reader-of-support")];
  const hidden = (field: string) =>
    refusedWith("access.field_denied", "Somebody for whom this runs may not read this field.", [field]);
  await act(does("ticket.watch", both), async ({ data }) => {
    const { get } = data("ticket");
    const record = await get(first);
    const { createdAt: _a, createdBy: _b, updatedAt: _c, updatedBy: _d, ...own } = record;
    assert.deepEqual(own, { id: first, version: 1, title: "first", team: "support" });
    assert.throws(() => record.secret, hidden("secret"));
    assert.throws(() => record.customer, hidden("customer"));
    assert.deepEqual(await get(first, { select: ["title"] }), { id: first, version: 1, title: "first" });
    await assert.rejects(get(first, { select: ["title", "secret"] }), hidden("secret"));
    await assert.rejects(get(first, { select: ["nothing"] }), /ticket has no field nothing/);
    for (const id of [idOf(8), idOf(9), kim, "no ID"]) {
      await assert.rejects(get(id), notFound);
      await assert.rejects(get(id, { lock: true }), notFound);
    }
    assert.equal((await get(first)).title, "first"); // The action can go on.
  });
  for (const bearers of [[member("closer-of-support"), member()], []]) {
    await act(does("ticket.watch", bearers), ({ data }) => assert.rejects(data("ticket").get(first), notFound));
  }
});

test(`${engine}: (S) the target has to meet the conditions of the right, after the right to read it`, async (t) => {
  const { load, change } = await desk(t);
  const [ofSupport, forKim] = [[member("closer-of-support")], [member("closer-for-kim")]];
  await load(target(ofSupport));
  await load(target(forKim));
  await assert.rejects(load(target(forKim, { id: second })), denied);
  await assert.rejects(load(target([...ofSupport, ...forKim], { id: second })), denied);
  await change(first, { team: "sales" });
  await assert.rejects(load(target(ofSupport)), denied);
  // Who may not read it hears nothing of a condition.
  await assert.rejects(load(target(worker, { readers: [member("reader-of-support")] })), notFound);
  await assert.rejects(load(target(ofSupport, { readers: [member("reader-of-support")] })), notFound);
  await assert.rejects(load(target(ofSupport, { id: idOf(9) })), notFound);
  await assert.rejects(load(target([], { readers: worker })), denied);
  // Each record has readers of its own.
  await assert.rejects(load([ticket(second), ticket(first, [member("reader-of-support")])]), notFound);
});

test(`${engine}: (S) a restriction on the action holds for everybody, and a role that it runs as opens nothing`, async (t) => {
  const { load, change } = await desk(t);
  const ofRole = does("ticket.close", [system("worker")]);
  const ofSupport = [member("closer-of-support")];
  await load(target(ofSupport), ofRole);
  await change(first, { title: "locked" });
  const restricted = refusedWith("access.restricted", "A ticket that is called locked stays open.");
  await assert.rejects(load(target()), restricted);
  await assert.rejects(load(target(), ofRole), restricted);
  await change(first, { team: "sales" });
  await assert.rejects(load(target(ofSupport, { readers: [system("worker")] }), ofRole), denied);
});
