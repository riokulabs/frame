// Runs code of an action in a helpdesk, with the rights that it gets here.
import type { TestContext } from "node:test";
import type { Principal } from "@unpublished/access";
import type { DataAccess } from "@unpublished/contracts";
import type { Session } from "@unpublished/database";
// Both from the source: a mark is made with a key of the module, and the built package would be another one.
import { remove } from "../../../src/delete/delete.ts";
import { giveOut } from "../../../src/give-out/give-out.ts";
import { restore } from "../../../src/restore/restore.ts";
import { historyOf } from "../../../src/run/history-of.ts";
import { makeRecordStore } from "../../../src/run/run.ts";
import { savesOf } from "../../../src/save/save.ts";
import { accessFor, acme, ana, desk, idOf, model } from "./desk.ts";

/** `asCode` runs code with these bearers, each time in a transaction of its own. */
export async function coding(t: TestContext, roles: Parameters<typeof desk>[1], own = model) {
  const { database, tables, save, saveIn, find } = await desk(t, roles, { foreignKeys: false, model: own });
  const options = { model: own, tables, access: accessFor(roles, own), catalog: [] };
  const head = {
    ...{ id: idOf(900), now: "2026-12-23T10:00:00.000Z", newId: () => idOf(901), action: "ticket.look" },
    ...({ cause: "request", caller: "member:1" } as const),
  };
  const asCode = <T>(
    bearers: readonly Principal[],
    work: (data: DataAccess) => Promise<T>,
    through = (session: Session): Session => session,
  ) =>
    database.transaction(acme, (whole) => {
      const session = through(whole);
      const by = { kind: "member", member: ana } as const;
      return work(
        savesOf(options, { remove, restore, giveOut, historyOf })(session, head).part(
          { name: "ticket.look", by },
          bearers,
        ).data,
      );
    });
  return { database, options, save, saveIn, find, asCode, read: makeRecordStore(database, options).read };
}
