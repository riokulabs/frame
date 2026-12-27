import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Field, Ref } from "@unpublished/schema";
import type { Engine } from "../../src/connect/connect.ts";
import { app, collection, csat } from "../fixtures/helpdesk-model.ts";
import { engines } from "../support/empty-database.ts";
import { acme, birch, idOf, makeDesk } from "../support/tables.ts";

const refused = { name: "DatabaseError", code: "database.reference" };
const free = { required: false, unique: false } as const;
const relation = (ref: Ref, name: string, target: Ref, rest: { required: boolean; unique: boolean } = free): Field => ({
  ...{ ...ref, name, type: "relation", target, global: false, onDelete: "restrict" },
  ...rest,
});

// A ticket names its last message, and a message its ticket.
const ticket = collection(app("col_ticket"), "ticket", [
  { ...app("fld_code"), name: "code", type: "string", max: 512, required: false, unique: true },
  relation(app("fld_last"), "last", app("col_message")),
]);
const message = collection(app("col_message"), "message", [
  relation(app("fld_ticket"), "ticket", app("col_ticket"), { required: true, unique: false }),
  relation(app("fld_closes"), "closes", app("col_ticket"), { required: false, unique: true }),
  relation(app("fld_answers"), "answers", app("col_message")),
  relation(app("fld_author"), "author", { owner: "core", id: "col_member" }),
  relation(app("fld_survey"), "survey", csat("col_survey")),
]);
const survey = collection(csat("col_survey"), "csat.survey", [
  relation(csat("fld_ticket"), "ticket", app("col_ticket"), { required: true, unique: true }),
]);

/** Records 1 to 3 are of acme and 11 to 13 of birch, in every table. Nobody has the ID 99. */
const [own, other, nobody] = [1, 11, 99];
async function fill({ add }: Pick<Awaited<ReturnType<typeof makeDesk>>, "add">) {
  for (const [workspace, first] of [[acme, own] as const, [birch, other] as const]) {
    for (const number of [first, first + 1, first + 2]) {
      await add("sys_member", workspace, number, { kind: "person", state: "active" });
      await add("ticket", workspace, number);
      await add("csat__survey", workspace, number, { ticket_id: idOf(number) });
    }
    await add("message", workspace, first, { ticket_id: idOf(first) });
  }
}

/** Every relation of the three collections, with a target of its own workspace, of another one, and with none. */
async function checkLinks({ add, ask }: Awaited<ReturnType<typeof makeDesk>>) {
  const columns = ["ticket_id", "closes_id", "answers_id", "author_id", "survey_id"];
  for (const [index, column] of columns.entries()) {
    const link = (number: number) =>
      add("message", acme, 20 + index, { ticket_id: idOf(own + 1), [column]: idOf(number) });
    await assert.rejects(link(other), refused, `${column} to another workspace`);
    await assert.rejects(link(nobody), refused, `${column} to nobody`);
    // The same statement with a right target, so the others were not refused for something else.
    await link(own);
  }
  const change = (number: number) => ask(`UPDATE ticket SET last_id = '${idOf(number)}' WHERE id = '${idOf(own)}'`);
  await assert.rejects(change(other), refused, "a change to another workspace");
  await assert.rejects(change(nobody), refused, "a change to nobody");
  await change(own);
  const [row] = await ask(`SELECT count(*) AS count FROM message WHERE workspace_id = '${acme}'`);
  assert.equal(Number(row?.count), 1 + columns.length);
}

for (const engine of engines) {
  test(`${engine}: RFC 17 rules 17 and 21: no relation leads to another workspace, or to nobody`, async (t) => {
    const desk = await makeDesk(t, engine);
    await desk.create(ticket, message, survey);
    await fill(desk);
    await checkLinks(desk);
  });
}

if (engines.includes("mariadb" satisfies Engine)) {
}
