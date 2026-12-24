// A desk whose tickets are changed: one action at a time, or two that meet.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import type { Seen } from "@unpublished/contracts";
import { type Session, type Table, tablesOf } from "@unpublished/database";
import type { Model } from "@unpublished/schema";
import { DataError, type Emitted } from "../../../src/save/save.ts";
import { databaseFor, engine } from "../../support/database.ts";
import { type Acting, acme, begun, idOf, member, model, now } from "./desk.ts";
import { everythingIn } from "./everything.ts";
import { provenIn } from "./proven.ts";

export const ticket = idOf(1);
export const later = "2026-12-24T08:00:00.000Z";
type Begun = ReturnType<typeof begun>;

/** The request itself asks for `ticket.update`. */
export const asked = (role = "editor"): Acting => ({
  ...{ bearers: [member(role)], head: { action: "ticket.update" }, part: { name: "ticket.update", asked: true } },
});
/** An action from code. */
export const code = (role = "editor"): Acting => ({
  ...{ bearers: [member(role)], head: { action: "ticket.raise" }, part: { name: "ticket.raise" } },
});

/** One ticket. `newer` is the model of the tables, if it is not the one that the code knows. */
export async function changingDesk(t: TestContext, first: object = {}, newer: Model = model) {
  const { database, tables: all, options } = await databaseFor(t, newer);
  const built = tablesOf(engine, model);
  assert.ok(built.ok);
  const tables: readonly Table[] = built.tables;
  let actions = 0;
  const act = <T>(
    acting: Acting,
    work: (action: Begun, session: Session) => Promise<T>,
    events: readonly Emitted[] = [],
  ) => {
    actions += 1;
    const head = { id: idOf(900 + actions), now: later, ...acting.head };
    return database.transaction(acme, async (session) => {
      const action = begun(session, tables, { from: 1000 * actions, ...acting, head });
      const answer = await work(action, session);
      await action.save.end(events);
      return answer;
    });
  };
  const change = (values: object, seen?: Seen, acting: Acting = asked()) =>
    act(acting, ({ data }) => data("ticket").update(ticket, { ...values }, seen));
  /** What no action can do yet. */
  const set = (values: object, id = ticket) =>
    database.transaction(acme, ({ build, run }) =>
      run(build.updateTable("ticket").set(values).where("workspace_id", "=", acme).where("id", "=", id)),
    );
  const everything = async () => provenIn(await everythingIn(database, all));
  /** The row of the ticket, without what all of them have. */
  const row = async () => {
    const { ticket: rows = [] } = await everything();
    return (rows as Record<string, unknown>[]).find(({ id }) => id === ticket) ?? assert.fail("There is no ticket.");
  };
  /** The entries of the ticket after the first one. */
  const entries = async () =>
    ((await everything()).changes ?? [])
      .filter(({ record, kind }) => record === ticket && kind !== "create")
      .map(({ version, part, values }) => ({ version, part, values }));
  await act({ head: { action: "ticket.create", now } }, ({ create }) => create({ id: ticket, title: "a", ...first }));
  return { act, change, set, everything, row, entries, database, options, tables };
}

export const refusedWith =
  (name: string, current?: DataError["current"], fields: readonly string[] = []) =>
  (error: unknown) => {
    assert.ok(error instanceof DataError, String(error));
    assert.deepEqual([error.code, error.current, error.fields], [name, current, fields]);
    return true;
  };
export const needed = refusedWith("data.version_required");
export const conflict = (version: number, changed: readonly string[]) =>
  refusedWith("data.version_conflict", { version, changed });
