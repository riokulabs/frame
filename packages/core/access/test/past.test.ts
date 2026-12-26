// Who may read what a record was before (RFC 22 rules 48 to 51, RFC 38 rule 19).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Principal } from "@unpublished/access";
import { allow, defineRestriction, defineRole } from "@unpublished/contracts";
import { ana, ids, problemsOf } from "./support/desk.ts";
import { accessIn, app, checkIn, type Given } from "./support/world.ts";

const tickets = app("col_ticket");
const titled =
  (value: string) =>
  ({ record }: Given) =>
    record.title.eq(value);
const reading = (rule?: object) => (rule === undefined ? allow("ticket.read") : allow("ticket.read", rule as never));
const restriction = (more: object, right = "ticket.read") =>
  defineRestriction(right, { must: titled("open"), message: "no", ...more } as never);

type Grants = readonly ReturnType<typeof allow>[];
const accessWith = (roles: Readonly<Record<string, Grants>>, more: Readonly<Record<string, unknown>> = {}) =>
  accessIn({
    ...Object.fromEntries(
      Object.entries(roles).map(([name, grants]) => [`a.ts ${name}`, defineRole(name, { grants })]),
    ),
    ...more,
  });
/** The fields that the past shows, for each condition. Nothing if it is closed. */
function pastFor(who: Principal, ...given: Parameters<typeof accessWith>) {
  const { never, sides } = accessWith(...given).pastOf([who], tickets);
  return never ? undefined : sides.map(({ parts }) => parts.map(({ fields }) => [...fields].sort()));
}
const title = ["app.fld_title"];

test("(S) a grant opens the past without a condition or with `history: true`, and with a condition alone it does not", () => {
  const open = { where: titled("open"), fields: ["title"] };
  const cases: readonly [what: string, grants: Grants, past: unknown][] = [
    ["no condition", [reading({ fields: ["title"] })], [[title]]],
    ["no condition, and false", [reading({ fields: ["title"], history: false })], [[title]]],
    ["a condition and `history: true`", [reading({ ...open, history: true })], [[title]]],
    ["a condition alone", [reading(open)], undefined],
    ["a condition and false", [reading({ ...open, history: false })], undefined],
    ["another right", [allow("ticket.delete")], undefined],
    // For reading now, these two become one part with both fields.
    [
      "the same condition twice, and one says it",
      [reading({ ...open, history: true }), reading({ ...open, fields: ["billingNotes"] })],
      [[title]],
    ],
  ];
  for (const [what, grants, past] of cases) {
    assert.deepEqual(pastFor(ana("agent"), { agent: grants }), past, what);
  }
});

test("(S) an agent reads the past only if its person may too, and the other way round", () => {
  const [wide, narrow] = [[reading({ fields: ["title"] })], [reading({ where: titled("open"), fields: ["title"] })]];
  const agent = (person: string, own: string): Principal => ({
    ...{ kind: "agent", chain: [{ roles: [own] }] },
    actsFor: { member: ids.ana, roles: [person] },
  });
  const past = (person: string, own: string) => pastFor(agent(person, own), { wide, narrow });
  assert.deepEqual(
    [past("wide", "wide"), past("wide", "narrow"), past("narrow", "wide")],
    [[[title], [title]], undefined, undefined],
  );
});

test("(S) one restriction without `history: true` closes the past for everybody, also without a condition", () => {
  const grants = { agent: [reading({ fields: ["title"] })] };
  const who = ana("agent");
  const saysIt = restriction({ history: true });
  assert.deepEqual(pastFor(who, grants, { "b.ts one": saysIt }), [[title]]);
  assert.equal(accessWith(grants, { "b.ts one": saysIt }).pastOf([who], tickets).must.length, 1);
  assert.equal(pastFor(who, grants, { "b.ts one": saysIt, "b.ts two": restriction({}) }), undefined);
  assert.equal(pastFor(who, grants, { "b.ts one": restriction({ history: false }) }), undefined);
  // It is about deleting, and says nothing about reading.
  assert.deepEqual(pastFor(who, grants, { "b.ts one": restriction({}, "ticket.delete") }), [[title]]);
});

test("`history` is true or false, and stands only where something is read", () => {
  const grants = [
    reading({ where: titled("open"), history: "yes" }),
    allow(["ticket.read", "ticket.delete"], { history: true } as never),
    reading({ history: undefined }),
  ];
  const found = problemsOf(
    checkIn({
      "a.ts agent": defineRole("agent", { grants }),
      "b.ts one": restriction({ history: 1 }),
      "b.ts two": restriction({ history: true }, "ticket.delete"),
    }),
  );
  assert.deepEqual(
    found.map(({ code, where, message }) => [code, where[0]?.replace("access/", ""), message]),
    [
      ["a.ts: agent: grants[0].history", "This is neither true nor false."],
      ["a.ts: agent: grants[1].history", 'A grant for ticket.delete cannot have "history".'],
      ["a.ts: agent: grants[2].history", '"history" is there, but undefined.'],
      ["b.ts: one: history", "This is neither true nor false."],
      ["b.ts: two: history", 'A restriction for ticket.delete cannot have "history".'],
    ].map((one) => ["access.invalid_rule", ...one]),
  );
});

test("(S) nobody gives a role that opens a past which they may not read themselves", () => {
  const where = titled("open");
  const [narrow, past, wide] = [
    reading({ where, fields: ["title"] }),
    { where, fields: ["title"], history: true },
    reading(),
  ];
  const missing = (giver: Grants, role: Grants) =>
    accessWith({ lead: giver, given: role }).missingFor(["lead"], "given");
  assert.deepEqual(missing([narrow], [reading(past)]), [{ right: "ticket.read", history: true }]);
  const both = reading({ ...past, fields: ["title", "billingNotes"] });
  assert.deepEqual(missing([narrow], [both]), [
    { right: "ticket.read", fields: [app("fld_billingNotes")], history: true },
  ]);
  assert.deepEqual(
    [
      missing([reading(past)], [reading(past)]),
      missing([wide], [reading(past)]),
      missing([reading(past)], [narrow]),
      missing([narrow], [narrow]),
    ],
    [[], [], [], []],
  );
});
