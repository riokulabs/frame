// RFC 28 rules 9, 11 and 14 on a server: whoever saves a new record saves the folded forms of its texts with it.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { fold } from "@unpublished/conditions";
import type { Session } from "@unpublished/database";
import { databaseFor, engine } from "../support/database.ts";
import { type Acting, acme, begun, birch, idOf, model } from "./support/desk.ts";
import { everythingIn } from "./support/everything.ts";

/** RFC 28 rule 5 makes the names. */
const ofTickets = "sys_fold1_ticket_9d63f9365f";
const ofCustomers = "sys_fold1_customer_068e0e66e4";
type Row = Readonly<Record<string, unknown>>;

async function desk(t: TestContext) {
  const { database, tables } = await databaseFor(t, model);
  /** Makes these in one transaction, and says how many statements that took. */
  const make = (collection: string, all: readonly object[], acting: Acting = {}, workspace = acme, before = () => {}) =>
    database.transaction(workspace, async (session) => {
      let sent = 0;
      const run: Session["run"] = (query) => {
        sent += 1;
        return session.run(query);
      };
      const own = { part: { name: `${collection}.create` }, ...acting };
      const { save, create } = begun({ ...session, run }, tables, own);
      for (const values of all) {
        await create(values, collection);
      }
      await save.end([]);
      before();
      return sent;
    });
  const everything = async () => (await everythingIn(database, tables)) as Record<string, Row[]>;
  return { make, everything };
}

const byId = (rows: readonly Row[] = []) => rows.toSorted((a, b) => (String(a.id) < String(b.id) ? -1 : 1));

test(`${engine}: RFC 28 rule 11: a new record has the folded form of each short text, in its own workspace`, async (t) => {
  const { make, everything } = await desk(t);
  const texts = {
    title: "\u00c9t\u00e9 E\u0301 STRASSE",
    team: "Stra\u00dfe",
    secret: "\u041f\u0420\u0418\u0412\u0415\u0422 1",
  };
  await make("ticket", [texts]);
  await make("ticket", [{ title: "OTHER", reference: "X1" }], {}, birch);
  const { [ofTickets]: folds } = await everything();
  assert.deepEqual(folds, [
    {
      ...{ workspace_id: acme, id: idOf(100), title: "ete e strasse", reference: null },
      ...{ team: "stra\u00dfe", secret: "\u043f\u0440\u0438\u0432\u0435\u0442 1" },
    },
    { workspace_id: birch, id: idOf(100), title: "other", reference: "x1", team: null, secret: null },
  ]);
});

test(`${engine}: RFC 28 rule 14: a record whose texts are all empty has its row too`, async (t) => {
  const { make, everything } = await desk(t);
  await make("customer", [{}]);
  const { [ofCustomers]: folds } = await everything();
  assert.deepEqual(folds, [{ workspace_id: acme, id: idOf(100), name: null, region: null }]);
});

test(`${engine}: RFC 28 rule 9: a collection without a short text has no such row, and sends no statement more`, async (t) => {
  const { make, everything } = await desk(t);
  // One for sys_record, one for the record, one for sys_commit, one for sys_outbox and two for its history. A long text has no folded form.
  assert.equal(await make("sample", [{ body: "LONG" }]), 6);
  assert.deepEqual(Object.keys(await everything()).toSorted(), [
    ...["sample", "sys_change", "sys_change_values", "sys_commit", "sys_outbox", "sys_record"],
  ]);
  assert.equal(await make("customer", [{}], { head: { id: idOf(1) }, from: 200 }), 7);
});

/** Letters that fold, signs that go, and pairs that join. */
const letters = [
  "a",
  "Z",
  "\u00c4",
  "\u00e9",
  "e\u0301",
  "\u0301",
  "\u00df",
  "\u0130",
  "\u03a3",
  "\u1112\u1161",
  "\u{1f600}",
  "\u0416",
  " ",
  "7",
];

test(`${engine}: RFC 28 rule 11: 1,000 generated records, two at once and some undone, have what fold gives`, async (t) => {
  const { make, everything } = await desk(t);
  let state = 28;
  /** The same each time, so that a failure can be repeated. */
  const random = (below: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % below;
  };
  const text = () => Array.from({ length: 1 + random(8) }, () => letters[random(letters.length)]).join("");
  const maybe = () => (random(4) === 0 ? null : text());
  const undo = new Error("undo");
  // 220 actions with 5 records each. Every 11th is undone at its end, so 200 with 1,000 records stay.
  const actions = Array.from({ length: 220 }, (_, index) => ({
    acting: { head: { id: idOf(100_000 + index) }, from: 1000 + 5 * index },
    isUndone: index % 11 === 0,
    all: Array.from({ length: 5 }, () => ({ title: `T${text()}`, team: maybe(), secret: maybe() })),
  }));
  const act = async ({ acting, isUndone, all }: (typeof actions)[number]) => {
    const end = () => {
      if (isUndone) {
        throw undo;
      }
    };
    const made = make("ticket", all, acting, acme, end);
    await (isUndone ? assert.rejects(made, undo) : made);
  };
  for (let index = 0; index < actions.length; index += 2) {
    await Promise.all(actions.slice(index, index + 2).map(act));
  }
  const expected = actions.flatMap(({ acting, isUndone, all }) =>
    all.flatMap(({ title, team, secret }, index) => {
      const folded = { title: fold(title), team: team && fold(team), secret: secret && fold(secret) };
      return isUndone ? [] : [{ workspace_id: acme, id: idOf(acting.from + index), reference: null, ...folded }];
    }),
  );
  assert.equal(expected.length, 1000);
  const { ticket, [ofTickets]: folds } = await everything();
  assert.deepEqual(byId(folds), byId(expected));
  assert.deepEqual(
    byId(ticket).map(({ id }) => id),
    byId(expected).map(({ id }) => id),
  );
});
