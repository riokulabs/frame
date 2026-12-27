// The short form says "not", follows a relation and looks at the records that point here. What it finds is compared with an
// answer that is worked out here, in memory, from the meaning of each word.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { both, empty, gt, lt, lte, none, not, notEmpty, oneOf, type RecordValues, some } from "@unpublished/contracts";
import { makeRecordStore } from "../../src/run/run.ts";
import { engine } from "../support/database.ts";
import { accessFor, acme, ana, desk, idOf, member, model, numbersOf, readsOf } from "./support/desk.ts";

const kim = { kind: "member", member: ana } as const;
const ticketFields = ["title", "team", "fee", "customer"];
const customerFields = ["name", "note", "parent"];
const roles = {
  /** Sees no customer whose note says "hidden". */
  some: [readsOf("ticket", ticketFields), readsOf("customer", customerFields, (record) => record.note?.eq("shown"))],
  all: [readsOf("ticket", ticketFields), readsOf("customer", customerFields)],
  /** Reads the name only of some of the customers that they see. */
  half: [
    readsOf("ticket", ticketFields),
    readsOf("customer", ["note", "parent"]),
    readsOf("customer", ["name"], (record) => record.note?.eq("shown")),
  ],
};

interface Customer {
  readonly name: string | null;
  readonly note: "shown" | "hidden";
  readonly parent: number | null;
}
interface Ticket {
  readonly team: string | null;
  readonly fee: readonly [amount: number, currency: string] | null;
  readonly customer: number | null;
}

async function opened(t: TestContext, customers: ReadonlyMap<number, Customer>, tickets: ReadonlyMap<number, Ticket>) {
  const { database, tables, saveIn } = await desk(t, roles, { foreignKeys: false });
  const link = (to: number | null) => (to === null ? null : idOf(to));
  await saveIn(
    acme,
    [...customers].map(([id, { name, note, parent }]) => [id, { name, note, parent_id: link(parent) }]),
    "customer",
  );
  await saveIn(
    acme,
    [...tickets].map(([id, { team, fee, customer }]) => [
      id,
      {
        team,
        title: `t${id}`,
        customer_id: link(customer),
        fee_amount: fee?.[0] ?? null,
        fee_currency: fee?.[1] ?? null,
      },
    ]),
  );
  const access = accessFor(roles);
  const now = () => new Date("2026-12-23T10:00:00Z");
  const store = makeRecordStore(database, { model, tables, access, catalog: [], now });
  return (role: keyof typeof roles) => store.read(acme, [member(role)], kim);
}

/** `undefined` is unknown: it does not fit, and neither does its opposite. */
type Answer = boolean | undefined;
const opposite = (one: Answer): Answer => (one === undefined ? undefined : !one);
const every = (all: readonly Answer[]): Answer =>
  all.includes(false) ? false : all.includes(undefined) ? undefined : true;
const any = (all: readonly Answer[]): Answer => opposite(every(all.map(opposite)));

/** The same numbers in each run, so that a failure can be seen again. */
function chooser(seed: number) {
  let state = seed;
  const below = (count: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return (state >>> 8) % count;
  };
  return { below, of: <T>(all: readonly T[]): T => all[below(all.length)] as T };
}
type Chooser = ReturnType<typeof chooser>;

/** What code writes for a field, and whether a value fits it. */
interface Asked<Value> {
  readonly value: unknown;
  readonly fits: (value: Value | null) => Answer;
}
const words = ["red", "blue", "green"];

function wordAsked(choose: Chooser, depth = 0): Asked<string> {
  const word = choose.of(words);
  switch (choose.below(depth > 1 ? 4 : 7)) {
    case 0:
      return { value: empty(), fits: (value) => value === null };
    case 1:
      return { value: notEmpty(), fits: (value) => value !== null };
    case 2: {
      const list = words.slice(0, choose.below(3));
      return { value: oneOf(list), fits: (value) => value !== null && list.includes(value) };
    }
    case 3:
      return { value: both(gt("a"), lt(word)), fits: (value) => value !== null && value > "a" && value < word };
    case 4:
      return { value: word, fits: (value) => value === word };
    default: {
      const inside = wordAsked(choose, depth + 1);
      return { value: not(inside.value), fits: (value) => opposite(inside.fits(value)) };
    }
  }
}

function feeAsked(choose: Chooser): Asked<NonNullable<Ticket["fee"]>> {
  const [most, currency] = [choose.of([3, 6]), choose.of(["EUR", "USD"])];
  const value = lte({ amount: `${most}`, currency });
  const fits = (fee: Ticket["fee"]): Answer =>
    fee === null ? false : fee[1] === currency ? fee[0] <= most : undefined;
  return choose.below(2) === 0 ? { value, fits } : { value: not(value), fits: (fee) => opposite(fits(fee)) };
}

test(`${engine}: (S) random conditions with paths, "not", "some" and "none" find what they say, and nothing behind a hidden record`, async (t) => {
  const choose = chooser(1688);
  const customers = new Map<number, Customer>(
    Array.from({ length: 12 }, (_, index) => [
      501 + index,
      {
        name: choose.of([...words, null]),
        note: choose.of(["shown", "shown", "hidden"]),
        parent: choose.of([null, 501 + choose.below(12)]),
      },
    ]),
  );
  const tickets = new Map<number, Ticket>(
    Array.from({ length: 40 }, (_, index) => [
      1 + index,
      {
        team: choose.of([...words, null]),
        fee: choose.of([null, [choose.below(9), choose.of(["EUR", "USD"])]]),
        customer: choose.of([null, 501 + choose.below(12), 501 + choose.below(12)]),
      },
    ]),
  );
  const read = (await opened(t, customers, tickets))("some");
  const isShown = (id: number) => customers.get(id)?.note === "shown";
  /** What is asked of a record behind a link. Without one, only the question for nothing fits. */
  const behind = (to: number | null, ofNone: Answer, ask: (customer: Customer) => Answer): Answer => {
    const customer = to === null ? undefined : customers.get(to);
    return to === null ? ofNone : customer === undefined || !isShown(to) ? undefined : ask(customer);
  };

  type Condition<Of> = readonly [key: string, value: unknown, fits: (record: Of) => Answer];
  const ofTicket = (): Condition<Ticket> => {
    const word = wordAsked(choose);
    const fee = feeAsked(choose);
    // A path is as empty as its field if there is no record on the way.
    const named = ({ name }: Customer) => word.fits(name);
    return choose.of<Condition<Ticket>>([
      ["team", word.value, ({ team }) => word.fits(team)],
      ["fee", fee.value, (ticket) => fee.fits(ticket.fee)],
      ["customer.name", word.value, ({ customer }) => behind(customer, word.fits(null), named)],
      [
        "customer.parent.name",
        word.value,
        ({ customer }) => behind(customer, word.fits(null), ({ parent }) => behind(parent, word.fits(null), named)),
      ],
    ]);
  };
  const together = <Of>(make: () => Condition<Of>) => {
    const all = [make(), make()];
    // The second one with the same key takes the place of the first.
    const parts = new Map(all.map((one) => [one[0], one]));
    return {
      where: Object.fromEntries([...parts].map(([key, [, value]]) => [key, value])) as RecordValues,
      fits: (record: Of) => every([...parts.values()].map(([, , fits]) => fits(record))),
    };
  };
  const pointingTo = (id: number) => [...tickets.values()].filter(({ customer }) => customer === id);
  const ofCustomer = (): Condition<readonly [id: number, customer: Customer]> => {
    const word = wordAsked(choose);
    const inside = together<Ticket>(() => {
      const other = wordAsked(choose);
      const fee = feeAsked(choose);
      return choose.of<Condition<Ticket>>([
        ["team", other.value, ({ team }) => other.fits(team)],
        ["fee", fee.value, (ticket) => fee.fits(ticket.fee)],
        [
          "customer.name",
          other.value,
          ({ customer }) => behind(customer, other.fits(null), ({ name }) => other.fits(name)),
        ],
      ]);
    });
    const ofAny = (id: number) => any(pointingTo(id).map(inside.fits));
    return choose.of<Condition<readonly [number, Customer]>>([
      ["name", word.value, ([, { name }]) => word.fits(name)],
      ["parent.name", word.value, ([, { parent }]) => behind(parent, word.fits(null), ({ name }) => word.fits(name))],
      ["ticket.customer", some(inside.where), ([id]) => ofAny(id)],
      ["ticket.customer", none(inside.where), ([id]) => opposite(ofAny(id))],
      ["ticket.customer", some(), ([id]) => pointingTo(id).length > 0],
      ["ticket.customer", none(), ([id]) => pointingTo(id).length === 0],
    ]);
  };

  let found = 0;
  for (let round = 0; round < 150; round += 1) {
    const { where, fits } = together(ofTicket);
    const expected = [...tickets].filter(([, ticket]) => fits(ticket) === true).map(([id]) => id);
    const { records } = await read("ticket").find({ where, sort: ["id"], limit: 200 });
    assert.deepEqual(numbersOf(records), expected, `ticket ${round}: ${Object.keys(where)}`);
    const others = together(ofCustomer);
    const fitting = [...customers].filter((one) => isShown(one[0]) && others.fits(one) === true).map(([id]) => id);
    const page = await read("customer").find({ where: others.where, sort: ["id"], limit: 200 });
    assert.deepEqual(numbersOf(page.records), fitting, `customer ${round}: ${Object.keys(others.where)}`);
    found += expected.length + fitting.length;
  }
  assert.ok(found > 1000, `${found}: such conditions say little.`);
});

test(`${engine}: each place of a short condition takes a path, "not" and "some"`, async (t) => {
  const customers = new Map<number, Customer>([
    [501, { name: "red", note: "shown", parent: null }],
    [502, { name: "blue", note: "shown", parent: 501 }],
  ]);
  const fee = [5, "EUR"] as const;
  const tickets = new Map<number, Ticket>([
    [1, { team: "red", fee, customer: 501 }],
    [2, { team: "blue", fee, customer: 502 }],
    [3, { team: null, fee, customer: null }],
  ]);
  const store = await opened(t, customers, tickets);
  const read = store("all");
  const cases: readonly [where: RecordValues, numbers: readonly number[]][] = [
    [{ "customer.name": "red" }, [1]],
    [{ "customer.parent.name": "red" }, [2]],
    [{ team: not("red") }, [2, 3]],
    [{ "customer.name": not("red") }, [2, 3]],
  ];
  const sort = ["id"];
  for (const [where, numbers] of cases) {
    const { find, each, findOne, count, sum } = read("ticket");
    assert.deepEqual(numbersOf((await find({ where, sort })).records), numbers);
    assert.deepEqual(numbersOf(await Array.fromAsync(each({ where, sort }))), numbers);
    assert.deepEqual((await findOne(where))?.id, idOf(numbers[0] ?? 0));
    assert.equal(await count(where), numbers.length);
    assert.deepEqual(await sum("fee", where), [{ amount: `${numbers.length * 5}.0000`, currency: "EUR" }]);
  }
  assert.equal(await read("ticket").exists({ team: not("red") }), true);
  const include = { "ticket.customer": { where: { "customer.name": not("blue") } } };
  const { records } = await read("customer").find({ where: { "ticket.customer": some() }, include, sort });
  const brought = records.map((one) => numbersOf((one["ticket.customer"] as { records: typeof records }).records));
  assert.deepEqual(brought, [[1], []]);
  // A name that is hidden on one of these customers would be told by what is found.
  const refused = { code: "access.field_not_readable" };
  await store("half")("ticket").count({ "customer.note": not("x") });
  for (const where of [{ "customer.name": "red" }, { "customer.name": not("red") }, { "customer.name": empty() }]) {
    await assert.rejects(store("half")("ticket").count(where), refused);
  }
  await assert.rejects(
    store("half")("customer").count({ "ticket.customer": some({ "customer.name": "red" }) }),
    refused,
  );

  // The mark of a page is good for the same words alone.
  const page = (word: string, after?: string) =>
    read("ticket").find({
      ...{ where: { "customer.name": not(word) }, sort, limit: 1 },
      ...(after !== undefined && { after }),
    });
  const { next, records: first } = await page("red");
  assert.deepEqual([numbersOf(first), numbersOf((await page("red", next)).records)], [[2], [3]]);
  await assert.rejects(page("green", next), { code: "data.page_mark_invalid" });
});
