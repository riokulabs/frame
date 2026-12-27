// RFC 24 rules 33, 43 and 55 on a server: which record an event may be about, and what is saved of it.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Principal } from "@unpublished/access";
import type { Emitted } from "../../src/save/save.ts";
import { engine } from "../support/database.ts";
import { changingDesk, code, later, refusedWith, ticket } from "./support/changing.ts";
import { type Acting, idOf, member } from "./support/desk.ts";

const about = (record: string, part = 0, name = "ticket.passed"): Emitted => ({ name, record, part });
/** Changes any ticket. What it may read is another question. */
const moving = (...roles: string[]): Acting => ({ ...code(), bearers: [member("editor", ...roles)] });
const hook = { name: "sla.watch", by: { kind: "system", role: "sla" }, causedBy: 0 } as const;
type Begun = Parameters<Parameters<Awaited<ReturnType<typeof changingDesk>>["act"]>[1]>[0];
const beginHook = ({ save }: Begun, ...bearers: Principal[]) => save.part(hook, bearers);

async function desk(t: TestContext, first: object = {}) {
  const own = await changingDesk(t, first);
  /** The actions since the ticket was made. */
  const commits = async () =>
    (((await own.everything()).sys_commit ?? []) as Record<string, unknown>[]).filter(({ at }) => at === later);
  const events = async () => (await commits()).map((row) => row["events"]);
  return { ...own, commits, events };
}

test(`${engine}: (S) rule 55: hidden, unknown and of another collection: one answer, and nothing is saved`, async (t) => {
  const { act, everything } = await desk(t, { team: "sales" });
  await act({}, ({ create }) => create({ name: "Kim" }, "customer"));
  const customer = idOf(2000);
  const before = await everything();
  const support = { ...code("reader-of-support") };
  const refusals: unknown[] = [];
  const refused = async (
    events: Emitted[],
    acting = support,
    work: (action: Begun) => Promise<unknown> = async () => {},
  ) => {
    const error = await act(acting, work, events).then(
      () => assert.fail("It was saved."),
      (one: unknown) => one,
    );
    assert.ok(refusedWith("data.not_found")(error));
    refusals.push({ ...(error as object), message: (error as Error).message });
    assert.deepEqual(await everything(), before);
  };
  for (const id of [ticket, idOf(77), customer, "no ID", ""]) {
    await refused([about(id)]);
  }
  const change = (values: object) => async (action: Begun) => {
    await action.data("ticket").update(ticket, { ...values }, { version: 1 });
    beginHook(action, member("reader-of-support"));
  };
  // It was one of sales before, and is one of nobody after. That it was one of support in between does not count.
  await refused([about(ticket, 1)], moving(), change({ team: "blue" }));
  await refused([about(ticket, 1)], moving(), async (action) => {
    await change({ team: "support" })(action);
    await action.data("ticket").update(ticket, { team: "blue" }, { version: 2 });
  });
  // One that this action made was not there before.
  await refused([about(idOf(3000), 1)], { ...moving("writer"), from: 3000 }, async (action) => {
    await action.create({ title: "new", team: "blue" });
    beginHook(action, member("reader-of-support"));
  });
  // Changed here, but no customer: its ID stands with the wrong collection.
  await refused([about(ticket, 0, "customer.passed")], moving("tasker"), change({ team: "blue" }));
  // One of two that would be good.
  await refused([about(ticket), about(idOf(77))], moving());
  assert.equal(new Set(refusals.map((one) => JSON.stringify(one))).size, 1);
});

test(`${engine}: (S) rule 55: each bearer of the part that emitted it has to be able to read the ticket`, async (t) => {
  const { act, everything } = await desk(t, { team: "sales" });
  const before = await everything();
  const both = { ...code(), bearers: [member("editor"), member("reader-of-support")] };
  await assert.rejects(
    act(both, async () => {}, [about(ticket)]),
    refusedWith("data.not_found"),
  );
  // The other part may read it, but did not emit it.
  const work = async (action: Begun) => beginHook(action, member("reader-of-support"));
  await assert.rejects(act(code(), work, [about(ticket, 1)]), refusedWith("data.not_found"));
  assert.deepEqual(await everything(), before);
});
