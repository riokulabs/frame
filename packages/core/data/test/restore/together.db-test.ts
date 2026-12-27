// Many records that come back at once are written together, and one alone as it always was.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { allow, defineRole } from "@unpublished/contracts";
import type { Database } from "@unpublished/database";
import type { Field, Model } from "@unpublished/schema";
import { DataError } from "../../src/error.ts";
import { actingFor, releaseOn } from "../delete/support/acting.ts";
import { heardBy } from "../delete/support/deleting.ts";
import { link, modelOf, text } from "../delete/support/models.ts";
import { acme, idOf, member } from "../save/support/desk.ts";
import { engine } from "../support/database.ts";

const all = [member("all")];
const toTicket = link("ticket", "ticket", "cascade", true);
const code = { ...text("code"), unique: true } as Field;

async function desk(t: TestContext, model: Model) {
  const rights = model.collections.flatMap(({ name }) =>
    ["read", "delete", "restore"].map((verb) => `${name}.${verb}`),
  );
  const own = { all: defineRole("all", { grants: rights.map((right) => allow(right)) }) };
  const { add, act, rows, others, tables } = await actingFor(t, { model, own });
  let sent: string[] = [];
  const database: Database = {
    ...others,
    transaction: (workspace, work, ...more) =>
      others.transaction(workspace, (session) => work(heardBy(session, (what) => sent.push(what))), ...more),
  };
  const { restore } = releaseOn({ model, own, database, tables, from: 800_000 });
  return {
    ...{ add, rows },
    remove: (id: string) => act(all, "ticket.delete", (data) => data("ticket").delete(id)),
    /** Gives what was sent for it, without the quotes of the server around names. */
    async restore(id: string) {
      sent = [];
      await restore(all, "ticket", id);
      return sent.map((one) => one.replace(/["`]/gu, "").replace(/\$\d+/gu, "?"));
    },
  };
}

test(`${engine}: (S) one value among 100 that is taken by now keeps all of them in the trash, and only its field is named`, async (t) => {
  const { add, remove, restore, rows } = await desk(t, modelOf({ ticket: [], task: [code, toTicket] }));
  const task = (id: number, ticket: number, value: string) => ({
    ...{ collection: "task", id: idOf(id), values: { ticket: idOf(ticket), code: value } },
  });
  await add(acme, [
    ...[1, 2].map((id) => ({ collection: "ticket", id: idOf(id) })),
    ...Array.from({ length: 100 }, (_, index) => task(1000 + index, 1, `T${index}`)),
  ]);
  await remove(idOf(1));
  await add(acme, [task(2000, 2, "T57")]);
  const before = await rows(acme);
  await assert.rejects(restore(idOf(1)), (error) => {
    assert.ok(error instanceof DataError);
    const { code: refusal, message, fields } = error;
    assert.deepEqual([refusal, message, fields], ["data.conflict", "Another record has this value already.", ["code"]]);
    return true;
  });
  assert.deepEqual(await rows(acme), before);
});
