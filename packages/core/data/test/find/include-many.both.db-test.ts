// What a relation from the other side brings along: several records for each one of the page (RFC 27 rules 6, 39 and 40).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { FoundRecord, Page } from "@unpublished/contracts";
import { DataError } from "@unpublished/data";
import type { Field, Model } from "@unpublished/schema";
import { engine } from "../support/database.ts";
import { acme, agent, app, birch, collection, desk, free, idOf, member, readsOf } from "./support/desk.ts";
import { counted } from "./support/paged.ts";

const field = (name: string, type: string, rest: object = {}) =>
  ({ ...app(`fld_${name}`), name, type, ...free, ...rest }) as Field;
const link = (name: string, to: string) =>
  field(name, "relation", { target: app(`col_${to}`), global: false, onDelete: "unlink" });
const pointing = (from: string, by: string) => ({ collection: app(`col_${from}`), field: app(`fld_${by}`) });
const states = [{ id: "st_open", name: "opened", category: "active", effects: [] }];
const status = field("status", "state", { initial: app("st_open"), transitions: [], states });
const text = { max: 20 };
const model: Model = {
  ...{ format: 1, hash: `sha256:${"0".repeat(64)}`, core: [] },
  collections: [
    { ...collection("ticket", [status, link("customer", "customer")]), pointedAtBy: [pointing("message", "ticket")] },
    {
      ...collection("customer", [field("number", "integer"), field("team", "string", text)]),
      pointedAtBy: [pointing("ticket", "customer"), pointing("message", "author")],
    },
    collection("message", [
      ...[link("ticket", "ticket"), link("author", "customer")],
      ...[field("sent", "integer"), field("secret", "integer"), field("team", "string", text)],
      field("kind", "enum", { options: ["note", "answer"] }),
    ]),
  ],
};
const customers = readsOf("customer", ["number", "team"]);
const others = [readsOf("ticket", ["status", "customer"]), customers];
const messages = ["ticket", "author", "sent", "team", "kind"];
const roles = {
  all: [...others, readsOf("message", [...messages, "secret"])],
  red: [...others, readsOf("message", messages, (record) => record.team?.eq("red"))],
  "no-link": [...others, readsOf("message", ["sent", "author", "team"])],
  // Not the numbers of all customers, only of those that are red.
  "red-customers": [
    ...[others[0] ?? customers, readsOf("message", messages)],
    readsOf("customer", ["number"], (record) => record.team?.eq("red")),
  ],
};
const all = [member("all")];
const deskFor = (t: TestContext) => desk(t, roles, { model, foreignKeys: false });

/** The numbers of what came along with each record, and whether there is more. */
const broughtBy = ({ records }: Pick<Page, "records">, name = "message.ticket") =>
  records.map((record) => {
    const { records: inside, more } = record[name] as { records: FoundRecord[]; more: boolean };
    return [inside.map(({ id }) => Number(id.slice(-12))), more];
  });
const bringing = (question: object) => ({ select: [], include: { "message.ticket": { select: [], ...question } } });
const of = (ticket: number, columns: object = {}) => ({ ticket_id: idOf(ticket), ...columns });

test(`${engine}: (S) rule 39: the rights come before the cut, and a hidden message is not told by "more"`, async (t) => {
  const { find, saveIn } = await deskFor(t);
  await saveIn(acme, [[1, {}]]);
  const teams = ["red", "red", "blue", "blue", "blue"];
  await saveIn(
    acme,
    teams.map((team, index) => [11 + index, of(1, { team, sent: index })] as const),
    "message",
  );
  const newest = (limit: number) => bringing({ sort: ["-sent"], limit });
  for (const bearers of [[member("red")], [agent(["all"], ["red"])], [agent(["red"], ["all"])]]) {
    assert.deepEqual(broughtBy(await find(bearers, newest(2))), [[[12, 11], false]]);
    assert.deepEqual(broughtBy(await find(bearers, newest(1))), [[[12], true]]);
  }
  assert.deepEqual(broughtBy(await find(all, newest(2))), [[[15, 14], true]]);
});

test(`${engine}: (S) rule 39: only messages of this workspace come, and only those that fit the filter`, async (t) => {
  const { find, saveIn } = await deskFor(t);
  await saveIn(acme, [[1, {}]]);
  await saveIn(birch, [[1, {}]]);
  await saveIn(birch, [[21, of(1, { sent: 9 })]], "message");
  await saveIn(
    acme,
    [1, 2, 3, 4].map((sent) => [10 + sent, of(1, { sent })] as const),
    "message",
  );
  const where = { field: "sent", op: "lte", value: 3 };
  assert.deepEqual(broughtBy(await find(all, bringing({}))), [[[11, 12, 13, 14], false]]);
  assert.deepEqual(broughtBy(await find(all, bringing({ where, sort: ["-sent"], limit: 2 }))), [[[13, 12], true]]);
});

test(`${engine}: (S) rule 17: in the order of an included question, a hidden author counts as none`, async (t) => {
  const { find, saveIn } = await deskFor(t);
  await saveIn(acme, [[1, {}]]);
  const authors = [
    [31, { number: 1, team: "red" }],
    [32, { number: 0, team: "blue" }],
    [33, { number: 5, team: "blue" }],
  ] as const;
  await saveIn(acme, authors, "customer");
  await saveIn(
    acme,
    [31, 33, 32].map((author, index) => [11 + index, of(1, { author_id: idOf(author) })] as const),
    "message",
  );
  const question = bringing({ sort: ["author.number"] });
  assert.deepEqual(broughtBy(await find(all, question)), [[[13, 11, 12], false]]);
  assert.deepEqual(broughtBy(await find([member("red-customers")], question)), [[[12, 13, 11], false]]);
});

test(`${engine}: (S) rules 13, 15 and 40: what is refused never reaches the database`, async (t) => {
  const { database, find } = await deskFor(t);
  const secret = { field: "secret", op: "eq", value: 1 };
  const refused: [role: string, question: object, code: string, fields: string[]][] = [
    ["no-link", bringing({}), "access.field_not_readable", ["message.ticket"]],
    ["red", bringing({ where: secret }), "access.field_not_readable", ["secret"]],
    ["red", bringing({ sort: ["-secret"] }), "access.field_not_readable", ["secret"]],
    // 73 tickets and 73 times 136 messages are 10,001.
    ["all", { ...bringing({ limit: 136 }), limit: 73 }, "data.query_too_large", ["include"]],
  ];
  await counted(database, async (at, statements) => {
    for (const [role, question, code, fields] of refused) {
      await assert.rejects(find([member(role)], question, { at }), (error) => {
        assert.ok(error instanceof DataError);
        assert.deepEqual([error.code, error.fields], [code, fields]);
        return true;
      });
    }
    assert.equal(statements.length, 0);
    // 200 tickets and 200 times 49 messages are 10,000.
    await find(all, { ...bringing({ limit: 49 }), limit: 200 }, { at });
    assert.equal(statements.length, 1);
  });
});
