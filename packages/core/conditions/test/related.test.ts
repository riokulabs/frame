// Conditions about related records, by hand (RFC 21 rules 13, 14, 16, 17, 23, 24 and 26).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type CheckedCondition,
  checkedParams,
  holds,
  type Item,
  type Kind,
  type Loaded,
  needsOf,
  type Params,
  type Plain,
  plainOf,
} from "@unpublished/conditions";
import {
  app,
  blue,
  customers,
  fromTasks,
  is,
  recordWith,
  red,
  tasks,
  team,
  title,
  toCustomer,
} from "./support/helpdesk.ts";

type Values = Readonly<Record<string, Item | null>>;
const kinds = ["filter", "access"] as const;
const status = app("fld_status");
const customer = app("fld_customer");
const isOpen = is(status, "text", "eq", "open");
const isShown = { field: app("fld_shown"), op: "eq", form: "boolean", value: true } as const;
const shown = () => isShown;

const about = (what: "some" | "every" | "none", condition: CheckedCondition) =>
  ({ relation: fromTasks, collection: tasks, [what]: condition }) as unknown as CheckedCondition;
const someCustomer = (some: CheckedCondition): CheckedCondition => ({
  ...{ relation: toCustomer, collection: customers, some },
});
/** In the plain form. */
const plainTasks = (what: "some" | "none", part: Plain) =>
  ({ relation: fromTasks, collection: tasks, [what]: part }) as unknown as Plain;
const plainCustomer = (what: "some" | "none", part: Plain) =>
  ({ relation: toCustomer, collection: customers, [what]: part }) as unknown as Plain;

/** A ticket with these tasks, and with the customer if there is one. */
const ticketWith = (values: Values, ofTasks: readonly Values[], ofCustomer?: Values, params?: Params): Loaded =>
  recordWith(values, (relation, condition) =>
    ("from" in relation ? ofTasks : ofCustomer === undefined ? [] : [ofCustomer]).some((related) =>
      holds(condition, recordWith(related), params),
    ),
  );
const answer = (kind: Kind, condition: CheckedCondition, ticket: Loaded, params?: Params) =>
  holds(plainOf({ kind, condition }, shown), ticket, params);
/** The condition and its `not`. */
const both = (kind: Kind, condition: CheckedCondition, ticket: Loaded, params?: Params) =>
  [condition, { not: condition }].map((one) => answer(kind, one, ticket, params));

test("RFC 21 rules 23 and 24: the plain form of `some`, `every` and `none`, with `shown` beside each condition", () => {
  const open: Plain = { field: status, op: "eq", form: "text", value: "open" };
  const closed: Plain = { field: status, op: "ne", form: "text", value: "open" };
  const isEmpty: Plain = { field: status, op: "isEmpty", form: "text" };
  const thereIsOne = plainTasks("some", isShown);
  const couldBeOpen: Plain = { or: [open, isEmpty] };
  const couldBeClosed: Plain = { or: [closed, isEmpty] };
  const cases: [Kind, CheckedCondition, Plain][] = [
    ["filter", about("some", isOpen), plainTasks("some", { and: [isShown, open] })],
    ["access", about("some", isOpen), plainTasks("some", { and: [isShown, open] })],
    ["filter", about("none", isOpen), plainTasks("none", { and: [isShown, open] })],
    ["access", about("none", isOpen), { and: [plainTasks("none", { and: [isShown, couldBeOpen] }), thereIsOne] }],
    ["filter", about("every", isOpen), plainTasks("none", { and: [isShown, { or: [closed, isEmpty] }] })],
    ["access", about("every", isOpen), { and: [plainTasks("none", { and: [isShown, couldBeClosed] }), thereIsOne] }],
    ["access", { not: about("every", isOpen) }, plainTasks("some", { and: [isShown, closed] })],
    ["access", { not: about("none", isOpen) }, plainTasks("some", { and: [isShown, open] })],
  ];
  for (const [kind, condition, expected] of cases) {
    assert.deepEqual(plainOf({ kind, condition }, shown), expected, `${kind} ${JSON.stringify(condition)}`);
  }
});

test("RFC 21 rules 17 and 23: the plain form of a param behind `every`, of the link itself, and of two relations", () => {
  const mine = is(team, "id", "eq", { param: "myTeam" });
  const notMine: Plain = { ...(mine as object), op: "ne" } as Plain;
  const unknownTeam: Plain[] = [{ field: team, op: "isEmpty", form: "id" }, { isMissing: "myTeam" }];
  assert.deepEqual(plainOf({ kind: "access", condition: about("every", mine) }, shown), {
    and: [plainTasks("none", { and: [isShown, { or: [notMine, ...unknownTeam] }] }), plainTasks("some", isShown)],
  });

  const comparison = is(customer, "id", "eq", blue);
  const link = { ...comparison, collection: customers };
  const isThere = plainCustomer("some", isShown);
  assert.deepEqual(plainOf({ kind: "access", condition: link }, shown), comparison);
  assert.deepEqual(plainOf({ kind: "filter", condition: link }, shown), { and: [comparison, isThere] });
  assert.deepEqual(plainOf({ kind: "filter", condition: { not: link } }, shown), {
    or: [{ and: [{ ...comparison, op: "ne" }, isThere] }, { field: customer, op: "isEmpty", form: "id" }],
  });

  const ofEach = ({ id }: { id: string }): Plain => ({ field: app(`fld_shown_${id}`), op: "isPresent", form: "text" });
  assert.deepEqual(plainOf({ kind: "filter", condition: someCustomer(about("some", isOpen)) }, ofEach), {
    ...plainCustomer("some", {
      and: [ofEach(customers), plainTasks("some", { and: [ofEach(tasks), isOpen as Plain] })],
    }),
  });
});

test("RFC 21 rule 13: an empty text as a param says nothing about related records, whichever way it is asked", () => {
  const params = { [checkedParams]: { mine: "" } };
  const ticket = ticketWith({}, [{ fld_status: "open", fld_shown: true }], undefined, params);
  for (const op of ["contains", "startsWith"] as const) {
    for (const what of ["some", "every", "none"] as const) {
      const condition = about(what, is(status, "text", op, { param: "mine" }));
      assert.deepEqual(both("access", condition, ticket, params), [false, false], `${what} ${op}`);
    }
  }
});

test("RFC 21 rules 16 and 17: a hidden customer is never found, neither by a condition nor by its opposite", () => {
  const hidden = { fld_name: "Kite", fld_shown: false };
  const ticket = ticketWith({ fld_customer: blue }, [], hidden);
  const link = (op: "eq" | "isEmpty" | "in", value?: Item | readonly Item[]) => ({
    ...is(customer, "id", op, value),
    collection: customers,
  });
  const isKite = is(app("fld_name"), "text", "eq", "Kite");
  const conditions = [someCustomer(isKite), link("isEmpty"), link("eq", blue), link("eq", red), link("in", [blue])];
  for (const condition of conditions) {
    assert.deepEqual(both("filter", condition, ticket), [false, false], JSON.stringify(condition));
    // Nor one that asks for the tickets of others with such a customer.
    for (const what of ["some", "every", "none"] as const) {
      const other = recordWith({}, (_, plain) =>
        holds(plain, {
          ...ticket,
          value: (field) => ("id" in field && field.id === "fld_shown" ? true : ticket.value(field)),
        }),
      );
      assert.deepEqual(
        both("filter", about(what, condition), other),
        [false, false],
        `${what} ${JSON.stringify(condition)}`,
      );
    }
  }
  // For access, the link itself is compared, whatever became of the customer.
  assert.deepEqual(both("access", someCustomer(isKite), ticket), [false, false]);
  assert.deepEqual(both("access", link("eq", blue), ticket), [true, false]);
  assert.deepEqual(both("access", link("isEmpty"), ticket), [false, true]);
  // No customer at all.
  const without = ticketWith({ fld_customer: null }, []);
  assert.deepEqual(both("filter", someCustomer(isKite), without), [false, true]);
  assert.deepEqual(both("access", someCustomer(isKite), without), [false, false]);
});

test("RFC 21 rule 17: a task without a customer is certainly not one of a given customer, and one with a hidden one may be", () => {
  const isOfBlue = { ...is(customer, "id", "eq", blue), collection: customers };
  const tasksOf = (values: Values, ofCustomer?: Values) =>
    recordWith({}, (_, plain) => holds(plain, ticketWith({ fld_shown: true, ...values }, [], ofCustomer)));
  assert.deepEqual(both("filter", about("none", isOfBlue), tasksOf({ fld_customer: null })), [true, false]);
  assert.deepEqual(both("filter", about("none", isOfBlue), tasksOf({ fld_customer: red }, { fld_shown: true })), [
    true,
    false,
  ]);
  assert.deepEqual(both("filter", about("none", isOfBlue), tasksOf({ fld_customer: red }, { fld_shown: false })), [
    false,
    false,
  ]);
});

test("RFC 21 rules 13 and 16: no tasks, and tasks that are all hidden, are the same", () => {
  const hidden = [
    { fld_status: "open", fld_shown: false },
    { fld_status: "closed", fld_shown: null },
  ];
  for (const ofTasks of [[], hidden]) {
    const ticket = ticketWith({}, ofTasks);
    for (const what of ["every", "none"] as const) {
      assert.deepEqual(both("filter", about(what, isOpen), ticket), [true, false]);
      assert.deepEqual(both("access", about(what, isOpen), ticket), [false, false]);
    }
    assert.deepEqual(both("filter", about("some", isOpen), ticket), [false, true]);
    assert.deepEqual(both("access", about("some", isOpen), ticket), [false, false]);
  }
});

test("RFC 21 rule 23: `no task belongs to my team` opens nothing when nobody knows my team", () => {
  const mine = is(team, "id", "eq", { param: "myTeam" });
  const ofTasks = [{ fld_team: red, fld_shown: true }];
  for (const what of ["some", "every", "none"] as const) {
    const unknown = { [checkedParams]: {} };
    assert.deepEqual(both("access", about(what, mine), ticketWith({}, ofTasks, undefined, unknown), unknown), [
      false,
      false,
    ]);
    const known = { [checkedParams]: { myTeam: blue } };
    const isNone = what === "none";
    assert.deepEqual(both("access", about(what, mine), ticketWith({}, ofTasks, undefined, known), known), [
      isNone,
      !isNone,
    ]);
  }
});

test("RFC 21 rule 13: `isEmpty` is always certain, also behind `every`", () => {
  const isEmpty = is(status, "text", "isEmpty");
  const empty = { fld_status: null, fld_shown: true };
  const full = { fld_status: "open", fld_shown: true };
  for (const kind of kinds) {
    assert.deepEqual(both(kind, about("every", isEmpty), ticketWith({}, [empty, empty])), [true, false]);
    assert.deepEqual(both(kind, about("every", isEmpty), ticketWith({}, [empty, full])), [false, true]);
    assert.deepEqual(both(kind, about("none", isEmpty), ticketWith({}, [full])), [true, false]);
  }
});

test("RFC 21 rule 24: plainOf throws when nobody says which records count", () => {
  const nothing = undefined as unknown as () => Plain;
  const onlyTasks = (({ id }: { id: string }) => (id === tasks.id ? isShown : undefined)) as unknown as () => Plain;
  for (const kind of kinds) {
    assert.throws(() => plainOf({ kind, condition: isOpen }, nothing), TypeError);
    assert.ok(plainOf({ kind, condition: about("every", isOpen) }, onlyTasks));
    for (const condition of [someCustomer(isOpen), about("none", someCustomer(isOpen))]) {
      assert.throws(() => plainOf({ kind, condition }, onlyTasks), TypeError);
    }
  }
});

test("RFC 21 rule 26: an answer about related records that is neither true nor false throws, and so does `every`", () => {
  const related = { relation: fromTasks, collection: tasks };
  for (const answered of [Promise.resolve(false), Promise.resolve(true), null, 0, 1]) {
    const ticket = recordWith({}, (() => answered) as unknown as Loaded["has"]);
    for (const plain of [
      { ...related, some: isShown },
      { ...related, none: isShown },
    ]) {
      assert.throws(() => holds(plain, ticket), TypeError);
    }
  }
  const every = { ...related, every: isShown } as unknown as Plain;
  assert.throws(
    () =>
      holds(
        every,
        recordWith({}, () => false),
      ),
    TypeError,
  );
});

test("RFC 21 rule 16: with only the record in the middle hidden, all is as if it were not there", () => {
  const fromTickets = { from: { collection: app("col_ticket"), field: customer } };
  const ofTickets = (what: "some" | "every" | "none", condition: CheckedCondition) =>
    ({ relation: fromTickets, collection: app("col_ticket"), [what]: condition }) as unknown as CheckedCondition;
  for (const fld_status of ["open", "closed", null]) {
    const hidden = ticketWith({ fld_shown: false }, [{ fld_status, fld_shown: true }]);
    const customerWith = (tickets: readonly Loaded[]) =>
      recordWith({}, (_, plain) => tickets.some((ticket) => holds(plain, ticket)));
    for (const kind of kinds) {
      for (const outer of ["some", "every", "none"] as const) {
        for (const inner of ["some", "every", "none"] as const) {
          const condition = ofTickets(outer, about(inner, isOpen));
          assert.deepEqual(both(kind, condition, customerWith([hidden])), both(kind, condition, customerWith([])));
        }
      }
    }
  }
});

test("RFC 21 rules 25 and 26: a relation that was not loaded throws, and needsOf names it once", () => {
  const isA = is(title, "text", "eq", "a");
  const related = [about("every", someCustomer(isOpen)), about("some", isOpen)];
  const silent = (() => undefined) as unknown as Loaded["has"];
  for (const [kind, condition] of kinds.flatMap((one) => [
    [one, { or: [isA, ...related] }] as const,
    [one, { and: [{ not: isA }, ...related] }] as const,
  ])) {
    const plain = plainOf({ kind, condition }, shown);
    assert.deepEqual(needsOf(plain), { fields: [title], relations: [fromTasks] });
    for (const ticket of [recordWith({ fld_title: "a" }), recordWith({ fld_title: "a" }, silent)]) {
      const message = "The relation app.col_task app.fld_ticket was not loaded.";
      assert.throws(() => holds(plain, ticket), { name: "TypeError", message });
    }
  }
});
