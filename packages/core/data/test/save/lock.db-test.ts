// RFC 24 rules 1 to 4 and RFC 23 rule 6: the records of an action are locked in one order before anything of them is read.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { openDatabase, type Session } from "@unpublished/database";
import { DataError } from "../../src/save/save.ts";
import { databaseFor, engine, onceOf } from "../support/database.ts";
import { type Acting, acme, begun, birch, idOf, member, model, system } from "./support/desk.ts";

const once = onceOf(test);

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
  /** Runs one action in a transaction of its own. `around` sends each lock. */
  const act = <T>(
    acting: Acting,
    work: (action: ReturnType<typeof begun>, session: Session) => Promise<T>,
    around: <A>(table: string, lock: () => Promise<A>) => Promise<A> = (_, lock) => lock(),
  ) =>
    database.transaction(acme, (session) => {
      const locking: Session = {
        ...session,
        lock: (table, ...given) => around(table, () => session.lock(table, ...given)),
        lockRow: (table, ...given) => around(table, () => session.lockRow(table, ...given)),
      };
      return work(begun(locking, tables, acting), session);
    });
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
const notFound = refusedWith("data.not_found", "There is no such record, or you may not see it.");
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
      async (table, lock) => {
        tables[own].push(table);
        const there = await lock();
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

once(`${engine}: \`get\` with \`lock\` keeps others out until the action ends`, async (t) => {
  const { act, change } = await desk(t);
  const { other } = await act(does("ticket.watch"), async ({ data }) => {
    await data("ticket").get(second, { lock: true });
    const call = change(second, { title: "late" });
    assert.equal(await isWaiting(call), true);
    return { other: call };
  });
  assert.equal(await other, 1);
});

once(`${engine}: (S) the target has to meet the conditions of the right, after the right to read it`, async (t) => {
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

once(
  `${engine}: (S) a restriction on the action holds for everybody, and a role that it runs as opens nothing`,
  async (t) => {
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
  },
);
