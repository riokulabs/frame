// The history of a record on a server: who may read it, what is hidden, page by page, and until when (RFC 25 rules 29 to 35
// and 47 to 56, RFC 22 rule 50).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { makeAccess, type Principal } from "@unpublished/access";
import { allow, defineRestriction, defineRole, type Grant, type HistoryPage, type Json } from "@unpublished/contracts";
import type { Session } from "@unpublished/database";
import { collect, writeHistory } from "../../src/history/history.ts";
import { historyOf } from "../../src/run/history-of.ts";
import { tableIn } from "../../src/save/places.ts";
import { collectionIn } from "../../src/save/save.ts";
import { acme, ana, begun, birch, idOf, member, model } from "../save/support/desk.ts";
import { databaseFor, engine } from "../support/database.ts";

const now = "2026-12-26T12:00:00.000Z";
const daysAgo = (days: number) => new Date(Date.parse(now) - days * 86_400_000).toISOString();
const ticket = idOf(1);

type Values = Readonly<Record<string, readonly [old: Json, now: Json]>>;
interface Written {
  readonly version: number;
  /** By the ID of the field. */
  readonly values: Values;
  readonly days?: number;
}
const free = (written: object) => written as never;
const isOfSupport = ({ record }: { record: { team: { eq(value: string): unknown } } }) => record.team.eq("support");
const isNotSupport = ({ record }: { record: { team: { ne(value: string): unknown } } }) => record.team.ne("support");
const isNorth = ({ record }: { record: { region: { eq(value: string): unknown } } }) => record.region.eq("north");
const customers = allow("customer.read", free({ fields: ["name"], where: isNorth }));

async function desk(t: TestContext, roles: Readonly<Record<string, readonly Grant[]>>, more: object = {}) {
  const { database, tables } = await databaseFor(t, model);
  const outcome = makeAccess({
    ...{ model, catalog: [], plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
    own: Object.entries({
      ...Object.fromEntries(Object.entries(roles).map(([name, grants]) => [name, defineRole(name, { grants })])),
      ...more,
    }).map(([name, value]) => ({ file: `access/${name}.ts`, name, value })),
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const { access } = outcome;
  let commits = 0;
  const create = (values: object, name = "ticket", { workspace = acme, days = 0 } = {}) =>
    database.transaction(workspace, async (session) => {
      const at = { head: { now: daysAgo(days), id: idOf(9000 + ++commits) }, part: { name: `${name}.create` } };
      const { create: make, save } = begun(session, tables, at);
      await make(values, name);
      await save.end([]);
    });
  /** Entries as an action leaves them, without a change of the record itself. */
  const write = (written: readonly Written[], id = ticket, of = "col_ticket") =>
    database.transaction(acme, async (session) => {
      for (const { version, values, days = 0 } of written) {
        const history = collect();
        history.add({
          ...{ collection: { owner: "app", id: of, mode: "normal" }, id, kind: "update", version, part: 0 },
          fields: Object.entries(values).map(([key, [old, value]]) => ({
            ...{ field: { owner: "app", id: key }, old, now: value, counts: true },
          })),
        });
        const head = {
          id: idOf(10_000 + ++commits),
          now: daysAgo(days),
          action: "ticket.raise",
          cause: "request",
        } as const;
        await writeHistory(session, head, [{ name: "ticket.raise", by: ana }], history.runs());
      }
    });
  const read = (
    role: string | readonly Principal[],
    options = {},
    { id = ticket, name = "ticket", workspace = acme } = {},
    through = (session: Session): Session => session,
  ) =>
    database.read(workspace, (whole) => {
      const session = through(whole);
      const bearers = typeof role === "string" ? [member(role)] : role;
      return historyOf(
        { model, tables, access, session },
        { collection: collectionIn(model, name), bearers, id, now },
        options,
      );
    });
  /** Straight in the table, past every rule. */
  const set = (name: string, values: object, id = ticket) =>
    database.transaction(acme, ({ build, run }) =>
      run(
        build
          .updateTable(tableIn(tables, collectionIn(model, name)).name)
          .set(values)
          .where("workspace_id", "=", acme)
          .where("id", "=", id),
      ),
    );
  return { create, write, read, set };
}
const code = (name: string) => (error: { code?: string; message: string }) => {
  assert.equal(error.code, name, error.message);
  assert.doesNotMatch(error.message, /marked/u);
  return true;
};
const versionsOf = ({ entries }: HistoryPage) => entries.map(({ version }) => version);
const reading = (rule: object = {}) => allow("ticket.read", free({ fields: ["title", "team"], ...rule }));

test(`${engine}: (S) what a record was before is for whoever has no condition, or one that opens it`, async (t) => {
  const where = isOfSupport;
  const roles = {
    "as-now": [reading({ where })],
    opened: [reading({ where, history: true })],
    always: [reading()],
    mixed: [allow("ticket.read", free({ fields: ["team"], where, history: true })), reading({ where })],
    // This one fits every ticket but those of support, and only the other one opens the past.
    other: [reading({ where: isNotSupport, history: true }), reading({ where })],
  };
  const { create, write, read, set } = await desk(t, roles);
  await create({ id: ticket, title: "now", team: "support" });
  await write([{ version: 2, values: { fld_title: ["marked", "now"], fld_team: ["sales", "support"] } }]);
  const newest = async (role: string) => (await read(role)).entries[0]?.fields;
  const [title, team] = [
    { field: "title", old: "marked", new: "now" },
    { field: "team", old: "sales", new: "support" },
  ];
  assert.deepEqual(
    [await newest("always"), await newest("opened"), await newest("mixed")],
    [[title, team], [title, team], [team]],
  );
  await assert.rejects(read("as-now"), code("access.denied"));
  await assert.rejects(read("other"), code("access.denied"));
  // Whoever asks for several needs a yes from each.
  await assert.rejects(read([member("always"), member("as-now")]), code("access.denied"));
  await set("ticket", { team: "sales" });
  for (const role of ["as-now", "opened", "mixed", "nobody"]) {
    await assert.rejects(read(role), code("data.not_found"), role);
  }
});

test(`${engine}: (S) a restriction that does not open the past closes it for everybody`, async (t) => {
  for (const [history, isOpen] of [
    [{}, false],
    [{ history: true }, true],
  ] as const) {
    const rule = free({ must: isOfSupport, message: "Only support", ...history });
    const { create, read } = await desk(t, { always: [reading()] }, { stays: defineRestriction("ticket.read", rule) });
    await create({ id: ticket, title: "marked", team: "support" });
    await (isOpen ? read("always") : assert.rejects(read("always"), code("access.denied")));
  }
});

test(`${engine}: (S) nothing hidden is in an answer: no field, no name and no link`, async (t) => {
  const { create, write, read, set } = await desk(t, {
    reader: [reading({ fields: ["title", "customer"] }), customers],
  });
  await create({ id: idOf(2), name: "seen" }, "customer");
  await set("customer", { region: "north" }, idOf(2));
  await create({ id: idOf(3), name: "marked" }, "customer");
  await create({ id: ticket, title: "a", secret: "marked" });
  await write([
    { version: 2, values: { fld_customer: [null, idOf(3)] } },
    { version: 3, values: { fld_secret: ["marked", null] } },
    { version: 4, values: { fld_customer: [idOf(3), idOf(2)], fld_gone: ["marked", "marked"] } },
    { version: 5, values: { fld_customer: [idOf(2), idOf(99)] } },
  ]);
  const page = await read("reader");
  assert.doesNotMatch(JSON.stringify(page), /marked|secret|000000000003|000000000099/u);
  const hidden = { unavailable: true };
  assert.deepEqual(
    page.entries.map(({ version, other, fields }) => [
      version,
      other,
      fields.find(({ field }) => field === "customer"),
    ]),
    [
      [5, undefined, { field: "customer", old: idOf(2), new: hidden }],
      [4, true, { field: "customer", old: hidden, new: idOf(2) }],
      [2, undefined, { field: "customer", old: null, new: hidden }],
      [1, undefined, undefined],
    ],
  );
});

test(`${engine}: (S) hidden, of another company, unknown and no ID at all: all are not found`, async (t) => {
  const { create, read } = await desk(t, {
    always: [reading()],
    support: [reading({ where: isOfSupport, history: true })],
  });
  await create({ id: ticket, title: "marked" });
  await create({ id: idOf(2), title: "marked" }, "ticket", { workspace: birch });
  for (const [role, id] of [
    ["support", ticket],
    ["nobody", ticket],
    ["always", idOf(2)],
    ["always", idOf(3)],
    ["always", "marked"],
  ] as const) {
    await assert.rejects(read(role, {}, { id }), { code: "data.not_found", message: "There is no such record." }, id);
  }
});

test(`${engine}: page by page, each entry that can be shown comes once, and hidden ones do not count`, async (t) => {
  const { create, write, read } = await desk(t, { reader: [reading({ fields: ["title"] })] });
  await create({ id: ticket, title: "a" });
  const isHidden = (version: number) => version % 3 === 0;
  const entry = (version: number, hidden: boolean): Written => ({
    ...{ version, values: hidden ? { fld_secret: [null, "marked"] } : { fld_title: ["a", "b"] } },
  });
  const numbers = (from: number, count: number) => Array.from({ length: count }, (_, index) => from + index);
  await write(numbers(2, 249).map((version) => entry(version, isHidden(version))));
  const seen: number[] = [];
  let page = await read("reader", { limit: 40 });
  for (; page.more; page = await read("reader", { limit: 40, before: page.next })) {
    assert.equal(page.entries.length, 40);
    seen.push(...versionsOf(page));
  }
  seen.push(...versionsOf(page));
  assert.equal(page.next, undefined);
  assert.deepEqual(
    seen,
    numbers(1, 250)
      .filter((version) => !isHidden(version))
      .reverse(),
  );

  // Two can be shown, and behind them only a hidden one. The one that made the record is too old.
  await create({ id: idOf(2), title: "a" }, "ticket", { days: 401 });
  await write([entry(2, true), entry(3, false), entry(4, false)], idOf(2));
  const pageOf2 = async (limit: number) => {
    const { more, next, ...rest } = await read("reader", { limit }, { id: idOf(2) });
    return [versionsOf({ more, ...rest }), more, next];
  };
  assert.deepEqual(
    [await pageOf2(1), await pageOf2(2), await pageOf2(3)],
    [
      [[4], true, 4],
      [[4, 3], false, undefined],
      [[4, 3], false, undefined],
    ],
  );
});

test(`${engine}: one call looks at 1,000 entries, and says where the next one goes on`, async (t) => {
  const { create, write, read } = await desk(t, { reader: [reading({ fields: ["title"] })] });
  await create({ id: ticket, title: "a" }, "ticket", { days: 401 });
  await write(
    Array.from({ length: 1000 }, (_, index) => ({ version: index + 3, values: { fld_secret: [null, "marked"] } })),
  );
  assert.deepEqual(await read("reader"), { entries: [], more: false }, "1,000 hidden ones and nothing behind them");
  await write([{ version: 2, values: { fld_title: ["a", "b"] } }]);
  assert.deepEqual(await read("reader"), { entries: [], more: true, next: 3 });
  const { more, ...page } = await read("reader", { before: 3 });
  assert.deepEqual([versionsOf({ more, ...page }), more], [[2], false]);
});

test(`${engine}: values are shown for 90 days and entries for 400, over months, and an append-only record keeps its own`, async (t) => {
  const { create, write, read } = await desk(t, {
    reader: [reading({ fields: ["title", "team"] }), allow("event.read", free({ fields: ["label"] }))],
  });
  await create({ id: ticket, title: "a" });
  const values: Values = { fld_title: ["old", "new"], fld_secret: ["marked", "marked"] };
  await write([
    { version: 2, days: 401, values },
    { version: 3, days: 399, values },
    { version: 4, days: 91, values },
    { version: 5, days: 89, values },
    { version: 6, days: 40, values },
  ]);
  const { entries, more } = await read("reader", {}, {});
  const named = { field: "title" };
  const whole = { ...named, old: "old", new: "new" };
  assert.deepEqual(
    entries.filter(({ version }) => version > 1).map(({ version, kept, fields }) => [version, kept, fields]),
    [
      [6, true, [whole]],
      [5, true, [whole]],
      [4, false, [named]],
      [3, false, [named]],
    ],
  );
  assert.equal(more, false);
  await create({ id: idOf(5), label: "kept" }, "event");
  const [made] = (await read("reader", {}, { id: idOf(5), name: "event" })).entries;
  assert.deepEqual(
    [made?.kind, made?.kept, made?.fields],
    ["create", true, [{ field: "label", old: null, new: "kept" }]],
  );
});

test("`before` and `limit` are whole numbers from 1, and a limit goes up to 100", async () => {
  const place = { session: { rows: () => assert.fail("A statement was sent.") } } as never;
  const asking = { collection: collectionIn(model, "ticket"), bearers: [], id: ticket, now };
  for (const [name, wrong] of [
    ["before", [0, -1, 1.5, "7", null, Number.NaN]],
    ["limit", [0, 101, 1.5, "7", null]],
  ] as const) {
    for (const value of wrong) {
      await assert.rejects(historyOf(place, asking, { [name]: value } as never), {
        code: "input.invalid",
        fields: [name],
      });
    }
  }
});

test(`${engine}: (S) S-050 pages with long texts have every entry once, end by what is shown, and are read in parts`, async (t) => {
  const { create, write, read } = await desk(t, {
    all: [allow("sample.read", free({ fields: ["count", "body"] }))],
    some: [allow("sample.read", free({ fields: ["count"] }))],
  });
  await create({ id: ticket, count: 1 }, "sample");
  const long = "a".repeat(3_000_000);
  await write(
    Array.from({ length: 12 }, (_, index) => ({
      version: index + 2,
      values: { fld_count: [index, index + 1], fld_body: index % 2 === 0 ? [null, long] : [long, null] },
    })),
    ticket,
    "col_sample",
  );
  let largest = 0;
  const watched = (session: Session): Session => ({
    ...session,
    rows: (async (query, shape) => {
      const found = await session.rows(query, shape);
      largest = Math.max(largest, JSON.stringify(found).length);
      return found;
    }) as Session["rows"],
  });
  const pagesOf = async (role: string) => {
    const pages: number[][] = [];
    for (let before: number | undefined; ; ) {
      const page = await read(role, before === undefined ? {} : { before }, { name: "sample" }, watched);
      pages.push(versionsOf(page));
      if (!page.more) {
        return pages;
      }
      before = page.next;
    }
  };
  assert.deepEqual(await pagesOf("all"), [
    [13, 12, 11, 10, 9],
    [8, 7, 6, 5, 4],
    [3, 2, 1],
  ]);
  assert.deepEqual(await pagesOf("some"), [[13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]]);
  assert.ok(largest < 16_100_000, `${largest} bytes at once`);
});
