// Whether whoever hands out a role holds it (RFC 38 rules 18 to 21). The roles are those of a help desk.
import assert from "node:assert/strict";
import { test } from "node:test";
import { allow, defineAttribute, defineRestriction, defineRole, except, related } from "@unpublished/contracts";
import { ids } from "./support/desk.ts";
import { accessIn, app, type Given } from "./support/world.ts";

type Grant = ReturnType<typeof allow>;
type Asked = (given: Given) => unknown;
/** The rule of a grant, with conditions that the types of an app would know. */
const rule = (written: { where?: Asked; check?: Asked; fields?: unknown }) => written as never;
const reading = (where: Asked) => allow("ticket.read", rule({ where, fields: ["title"] }));
const changing = (written: { where?: Asked; check?: Asked }) =>
  allow("ticket.update", rule({ ...written, fields: ["title"] }));

const isOpen: Asked = ({ record }) => record.title.eq("open");
const isMine: Asked = ({ record, principal }) => record.lead.eq(principal.member);
const isBilled: Asked = ({ record }) => record.billingNotes.isSet();
const isOfMyTeams: Asked = ({ record, principal }) => record.team.in(principal.teams);
const both =
  (one: Asked, other: Asked): Asked =>
  (given) =>
    (one(given) as { and(other: unknown): unknown }).and(other(given));
const either =
  (one: Asked, other: Asked): Asked =>
  (given) =>
    (one(given) as { or(other: unknown): unknown }).or(other(given));
const not =
  (one: Asked): Asked =>
  (given) =>
    (one(given) as { not(): unknown }).not();

const ticketFields = ["title", "billingNotes", "confidential", "team", "lead", "customer", "gone"];
const everyField = (name: string) => allow(`${name}.read`, {} as never);
const teams = defineAttribute("teams", {
  from: "team",
  where: (({ record, principal }: Given) =>
    related(record, "seat.team").some((seat) => seat.member.eq(principal.member))) as never,
});

function missing(giver: readonly Grant[] | Readonly<Record<string, readonly Grant[]>>, role: readonly Grant[]) {
  const roles = Array.isArray(giver) ? { lead: giver } : (giver as Readonly<Record<string, readonly Grant[]>>);
  const access = accessIn({
    "a.ts teams": teams,
    ...Object.fromEntries(
      Object.entries({ ...roles, given: role }).map(([name, grants]) => [`b.ts ${name}`, defineRole(name, { grants })]),
    ),
  });
  return access.missingFor(Object.keys(roles), "given");
}
const refs = (...names: string[]) => names.map((name) => app(`fld_${name}`));
const title = { right: "ticket.read", fields: refs("title") };

test("RFC 38 rule 19: a grant is held with the same right, every field and the same condition", () => {
  assert.deepEqual(missing([reading(isOpen)], [reading(isOpen)]), []);
  assert.deepEqual(missing([reading(isOpen)], [allow("ticket.delete", rule({ where: isOpen }))]), [
    { right: "ticket.delete" },
  ]);
  const titleAndTeam = allow("ticket.read", { fields: ["title", "team"] } as never);
  const onlyTitle = allow("ticket.read", { fields: ["title"] } as never);
  assert.deepEqual(missing([titleAndTeam], [onlyTitle]), []);
  assert.deepEqual(missing([onlyTitle], [titleAndTeam]), [{ right: "ticket.read", fields: refs("team") }]);
  // Without a list, a grant covers each field of today.
  const listed = allow("ticket.read", { fields: ticketFields } as never);
  assert.deepEqual(missing([everyField("ticket")], [listed]), []);
  assert.deepEqual(missing([listed], [everyField("ticket")]), []);
  const withoutNotes = allow("ticket.read", { fields: except("billingNotes") } as never);
  assert.deepEqual(missing([listed], [withoutNotes]), []);
  assert.deepEqual(missing([withoutNotes], [listed]), [{ right: "ticket.read", fields: refs("billingNotes") }]);
  assert.deepEqual(missing([allow("report.send")], [allow("report.send")]), []);
  assert.deepEqual(missing([], [allow("report.send")]), [{ right: "report.send" }]);
  assert.deepEqual(missing([], []), []);
});

test("RFC 38 rule 20: with one more part it is narrower, with one less or with an or it is not", () => {
  /** Every ticket that it shows has its lead too. So one more part may use the lead. */
  const wide = (where: Asked) => allow("ticket.read", rule({ where, fields: ["title", "lead"] }));
  const inBoth = both(isOpen, isMine);
  const cases: readonly [what: string, has: Grant, given: Asked, isHeld: boolean][] = [
    ["no condition", everyField("ticket"), isOpen, true],
    ["one part more", wide(isOpen), inBoth, true],
    ["the same in another order", reading(both(isMine, isOpen)), inBoth, true],
    ["the same through a double not", reading(isOpen), not(not(isOpen)), true],
    ["a not of an or", wide(not(isOpen)), not(either(isOpen, isMine)), true],
    ["one part less", wide(inBoth), isOpen, false],
    ["an and in an and, and a part twice", wide(isOpen), both(isMine, both(isOpen, inBoth)), true],
    ["an or", wide(isOpen), either(isOpen, isMine), false],
    ["an or in place of the and", wide(inBoth), either(isOpen, isMine), false],
    ["an or with one part more", wide(either(isOpen, isMine)), either(either(isOpen, isMine), isBilled), false],
    ["the opposite", wide(isOpen), not(isOpen), false],
    ["another value", wide(isOpen), ({ record }) => record.title.eq("closed"), false],
    ["another person", wide(isMine), ({ record }) => record.lead.eq(ids.ana), false],
  ];
  for (const [what, has, given, isHeld] of cases) {
    assert.deepEqual(missing([has], [reading(given)]), isHeld ? [] : [title], what);
  }
  assert.deepEqual(missing([wide(isOpen)], [allow("ticket.read", { fields: ["title"] } as never)]), [title]);
});

test("RFC 38 rule 20: one more part may use only what the giver reads on every ticket", () => {
  const some = (field: string) => allow("ticket.read", rule({ where: isMine, fields: [field] }));
  const all = (...fields: string[]) => allow("ticket.read", rule({ fields }));
  const update = allow("ticket.update", { fields: ["title"] } as never);
  const given = [changing({ where: isBilled })];
  const notHeld = [{ right: "ticket.update", fields: refs("title") }];
  assert.deepEqual(missing([update, all("title", "billingNotes")], given), []);
  assert.deepEqual(missing([update, all("title")], given), notHeld);
  assert.deepEqual(missing([update, all("title"), some("billingNotes")], given), notHeld);
  assert.deepEqual(missing([update], given), notHeld);
  // Not one more part: the giver has it too, and learns nothing by it.
  assert.deepEqual(missing([changing({ where: isBilled })], given), []);
  // What stands deeper counts as well.
  assert.deepEqual(missing([update, all("title")], [changing({ where: either(isOpen, not(isBilled)) })]), notHeld);
});

test("RFC 38 rule 20: the same over a relation, in both directions", () => {
  const update = allow("ticket.update", { fields: ["title"] } as never);
  const notHeld = [{ right: "ticket.update", fields: refs("title") }];
  const ofCustomer = [changing({ where: ({ record }) => record.customer.title.eq("big") })];
  const customers = (fields: readonly string[], where?: Asked) =>
    allow("customer.read", rule({ fields, ...(where && { where }) }));
  assert.deepEqual(missing([update, everyField("ticket"), customers(["title"])], ofCustomer), []);
  assert.deepEqual(missing([update, everyField("ticket"), customers(["lead"])], ofCustomer), notHeld);
  assert.deepEqual(
    missing([update, everyField("ticket"), customers(["lead"]), customers(["title"], isMine)], ofCustomer),
    notHeld,
  );
  assert.deepEqual(missing([update, everyField("ticket")], ofCustomer), notHeld);
  // The link itself tells something too.
  const withoutLink = allow("ticket.read", { fields: except("customer") } as never);
  assert.deepEqual(missing([update, withoutLink, customers(["title"])], ofCustomer), notHeld);

  const approved = [
    changing({ where: ({ record }) => related(record, "approver.ticket").some((one) => one.active.eq(true)) }),
  ];
  const approvers = (...fields: string[]) => allow("approver.read", { fields } as never);
  assert.deepEqual(missing([update, approvers("ticket", "active")], approved), []);
  assert.deepEqual(missing([update, approvers("ticket")], approved), notHeld);
  assert.deepEqual(missing([update, approvers("active")], approved), notHeld);
});

test("RFC 38 rule 20: an attribute is held by the same one, and as one more part by whoever reads what it uses", () => {
  assert.deepEqual(missing([reading(isOfMyTeams)], [reading(isOfMyTeams)]), []);
  const seats = everyField("seat");
  assert.deepEqual(missing([everyField("ticket"), seats], [reading(isOfMyTeams)]), []);
  assert.deepEqual(missing([everyField("ticket")], [reading(isOfMyTeams)]), [title]);
});

test("RFC 38 rule 19: without a check, the where counts in its place, both ways round", () => {
  const readers = everyField("ticket");
  const notHeld = [{ right: "ticket.update", fields: refs("title") }];
  const cases: readonly [has: Parameters<typeof changing>[0], given: Parameters<typeof changing>[0], boolean][] = [
    [{ where: isOpen }, { where: isOpen, check: isOpen }, true],
    [{ where: isOpen, check: isOpen }, { where: isOpen }, true],
    [{ where: isOpen }, { where: isOpen, check: both(isOpen, isMine) }, true],
    [{ where: isOpen, check: isMine }, { where: both(isOpen, isMine) }, true],
    [{ check: isMine }, { where: isMine }, true],
    [{}, { where: isOpen, check: isMine }, true],
    [{ where: isOpen }, { where: isOpen, check: isMine }, false],
    [{ where: isOpen, check: isMine }, { where: isOpen }, false],
    [{ check: isMine }, { where: isOpen }, false],
    [{ where: isOpen }, { check: isOpen }, false],
  ];
  for (const [index, [has, given, isHeld]] of cases.entries()) {
    assert.deepEqual(missing([changing(has), readers], [changing(given)]), isHeld ? [] : notHeld, `case ${index}`);
  }
});

test("RFC 38 rule 21: two grants that only together cover it do not hold it", () => {
  const readers = everyField("ticket");
  const update = (written: object) => allow("ticket.update", written as never);
  const wanted = update({ fields: ["title", "team"] });
  // One of them is named, the one that lacks least. Here both lack one field.
  const notHeld = [{ right: "ticket.update", fields: refs("team") }];
  assert.deepEqual(missing([update({ fields: ["title"] }), update({ fields: ["team"] }), readers], [wanted]), notHeld);
  assert.deepEqual(
    missing({ one: [update({ fields: ["title"] }), readers], other: [update({ fields: ["team"] })] }, [wanted]),
    notHeld,
  );
  assert.deepEqual(missing({ one: [readers], other: [wanted] }, [wanted]), []);
  const openOrNot = [changing({ where: isOpen }), changing({ where: not(isOpen) }), readers];
  assert.deepEqual(missing(openOrNot, [changing({})]), [{ right: "ticket.update", fields: refs("title") }]);
});

test("RFC 38 rule 21: each grant that is missing is named, with its fields and no condition", () => {
  const given = [reading(isOpen), allow("ticket.close", rule({ where: isMine })), allow("report.send"), changing({})];
  assert.deepEqual(missing([allow("report.send")], given), [
    title,
    { right: "ticket.close" },
    { right: "ticket.update", fields: refs("title") },
  ]);
  assert.deepEqual(missing([], [everyField("ticket")]), [{ right: "ticket.read", fields: refs(...ticketFields) }]);
});

const readable: Asked = ({ record }) => record.ticket.isReadable();
const messages = (where: Asked) => allow("message.read", rule({ where, fields: ["title"] }));
const message = { right: "message.read", fields: refs("title") };

test("RFC 38 rule 20: isReadable() counts as it was written, unless it stands turned around", () => {
  const all = everyField("message");
  assert.deepEqual(missing([messages(readable)], [messages(readable)]), []);
  assert.deepEqual(missing([all], [messages(readable)]), []);
  assert.deepEqual(missing([messages(readable)], [messages(not(readable))]), [message]);
  assert.deepEqual(missing([messages(not(readable))], [messages(not(readable))]), [message]);
  // Also where the part with it is not the one that differs.
  const isTurned = both(isMine, not(readable));
  assert.deepEqual(missing([messages(isMine), all], [messages(isTurned)]), []);
  assert.deepEqual(missing([messages(isMine)], [messages(isTurned)]), [message]);
  assert.deepEqual(missing([all], [messages(not(readable))]), []);
  assert.deepEqual(missing([messages(readable)], [messages(not(not(readable)))]), []);
});

test("RFC 38 rule 20: a none turns isReadable() around, a not inside of it turns it back, and every does neither", () => {
  const cases = [
    ["some", false, true],
    ["some", true, false],
    ["every", false, true],
    ["every", true, false],
    ["none", false, false],
    ["none", true, true],
  ] as const;
  for (const [kind, isNot, isHeld] of cases) {
    // A rule may not decide anything itself, so this stands outside of it.
    const asked = (one: Given["record"]) => (isNot ? one.ticket.isReadable().not() : one.ticket.isReadable());
    const where: Asked = ({ record }) => related(record, "message.ticket")[kind](asked as never);
    const grant = [allow("ticket.close", rule({ where }))];
    assert.deepEqual(missing(grant, grant), isHeld ? [] : [{ right: "ticket.close" }], `${kind}, ${isNot}`);
  }
});

/** The roles of an app, by their names. */
const accessOf = (roles: Readonly<Record<string, readonly Grant[]>>, more: Readonly<Record<string, unknown>> = {}) =>
  accessIn({
    ...Object.fromEntries(
      Object.entries(roles).map(([name, grants]) => [`b.ts ${name}`, defineRole(name, { grants })]),
    ),
    ...more,
  });

test("RFC 38 rule 18: who has a role holds it, but not a grant with isReadable() turned around", () => {
  const { missingFor } = accessOf({
    support: [reading(isBilled), messages(not(readable)), changing({ check: isOpen })],
    all: [everyField("message")],
  });
  assert.deepEqual(missingFor(["support"], "support"), [message]);
  assert.deepEqual(missingFor(["support", "all"], "support"), []);
  // The turned one may stand in the check too.
  const inCheck = accessOf({
    support: [allow("message.update", rule({ where: isMine, check: not(readable), fields: ["title"] }))],
  });
  assert.deepEqual(inCheck.missingFor(["support"], "support"), [{ right: "message.update", fields: refs("title") }]);
});

test("RFC 38 rules 9 and 18: only an owner holds owner, also if a role has rights of the owner", () => {
  const boss = [allow("core.member.read"), allow("core.role.list"), allow("core.token.list")];
  const { missingFor } = accessOf({ boss, support: [reading(isOpen)] });
  const ofOwner = [
    { right: "core.member.read", fields: [{ owner: "core", id: "fld_name" }] },
    ...["core.member.update", "core.role.give", "core.role.take", "core.role.list"].map((right) => ({ right })),
    ...["core.token.create", "core.token.list", "core.token.stop"].map((right) => ({ right })),
  ];
  assert.deepEqual(missingFor(["boss"], "core.owner"), ofOwner);
  assert.deepEqual(missingFor([], "core.owner"), ofOwner);
  assert.deepEqual(missingFor(["boss", "core.owner"], "core.owner"), []);
  assert.deepEqual(missingFor(["core.owner"], "boss"), []);
  // An owner opens nothing. They may give this role all the same, and whoever asks looks at that first (rule 15).
  assert.deepEqual(missingFor(["core.owner"], "support"), [title]);
});

test("RFC 38 rule 15: a role that is gone is held by nobody, not even by whoever has it", () => {
  const { missingFor } = accessOf({ support: [reading(isOpen)] });
  for (const gone of ["former", "public", "toString", "__proto__", ""]) {
    assert.equal(missingFor(["support", gone], gone), undefined, gone);
  }
  // It gives nothing to whoever has it either.
  assert.deepEqual(missingFor(["former"], "support"), [title]);
});

test("RFC 38 rule 19: a restriction is no grant, and holds for both", () => {
  const { missingFor } = accessOf(
    { lead: [reading(isOpen)], support: [reading(isOpen)] },
    { "c.ts must": defineRestriction("ticket.read", { must: isMine as never, message: "Not yours" }) },
  );
  assert.deepEqual(missingFor(["lead"], "support"), []);
});
