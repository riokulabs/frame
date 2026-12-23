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

/** Opens the desk on a MariaDB that makes its tables otherwise, when nobody tells it how. */
async function strangeDesk(t: TestContext) {
  const settings = await makeDesk(t, "mariadb");
  const [before] = await settings.ask(
    "SELECT @@GLOBAL.default_storage_engine AS engine, @@GLOBAL.innodb_default_row_format AS format",
  );
  const set = async (engine: unknown, format: unknown) => {
    await settings.ask(`SET GLOBAL default_storage_engine = ${engine}`);
    await settings.ask(`SET GLOBAL innodb_default_row_format = ${format}`);
  };
  await set("Aria", "compact");
  try {
    // A connection takes over what holds when it opens.
    const desk = await makeDesk(t, "mariadb");
    await desk.ask("CREATE TABLE usual (id int)");
    await desk.ask("CREATE TABLE compact (id int) ENGINE=InnoDB");
    await desk.create(ticket, message, survey);
    return desk;
  } finally {
    await set(before?.engine, before?.format);
  }
}

for (const engine of engines) {
  test(`${engine}: RFC 17 rules 17 and 21: no relation leads to another workspace, or to nobody`, async (t) => {
    const desk = await makeDesk(t, engine);
    await desk.create(ticket, message, survey);
    await fill(desk);
    await checkLinks(desk);
  });

  test(`${engine}: RFC 17 rule 17: a record that another one points to stays`, async (t) => {
    const desk = await makeDesk(t, engine);
    await desk.create(ticket, message, survey);
    await fill(desk);
    const remove = (table: string) =>
      desk.ask(`DELETE FROM ${table} WHERE workspace_id = '${acme}' AND id = '${idOf(own)}'`);
    await assert.rejects(remove("ticket"), refused);
    await remove("message");
    await remove("csat__survey");
    await remove("ticket");
  });
}

if (engines.includes("mariadb" satisfies Engine)) {
  test("mariadb: RFC 17 rule 26: links hold on a server with another engine and row format", async (t) => {
    const desk = await strangeDesk(t);
    const tables = await desk.ask(
      `SELECT table_name AS name, engine AS engine, row_format AS format FROM information_schema.tables
       WHERE table_schema = DATABASE()`,
    );
    const made = new Map(tables.map(({ name, engine, format }) => [name, `${engine} ${format}`]));
    // So the server really makes other tables than ours.
    assert.equal(made.get("usual")?.split(" ")[0], "Aria");
    assert.equal(made.get("compact"), "InnoDB Compact");
    made.delete("usual");
    made.delete("compact");
    assert.deepEqual([...new Set(made.values())], ["InnoDB Dynamic"]);
    // The whole text is in its index, and not only the beginning.
    const parts = await desk.ask(
      `SELECT sub_part AS part FROM information_schema.statistics
       WHERE table_schema = DATABASE() AND table_name = 'ticket' AND column_name = 'code'`,
    );
    assert.deepEqual(parts, [{ part: null }]);
    await fill(desk);
    await checkLinks(desk);
  });
}
