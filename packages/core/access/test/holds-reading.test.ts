// Which fields one more part of a condition may use: those that the giver reads on every record (RFC 38 rule 20).
import assert from "node:assert/strict";
import { test } from "node:test";
import { allow, defineRestriction, defineRole } from "@unpublished/contracts";
import { accessIn, type Given } from "./support/world.ts";

type Grant = ReturnType<typeof allow>;
type Asked = (given: Given) => unknown;
const rule = (written: { where?: Asked; check?: Asked; fields?: unknown }) => written as never;
const reading = (where: Asked) => allow("ticket.read", rule({ where, fields: ["title"] }));
const changing = (written: { where?: Asked; check?: Asked }) =>
  allow("ticket.update", rule({ ...written, fields: ["title"] }));

const isOpen: Asked = ({ record }) => record.title.eq("open");
const isMine: Asked = ({ record, principal }) => record.lead.eq(principal.member);
const isBilled: Asked = ({ record }) => record.billingNotes.isSet();
const isOpenAndBilled: Asked = ({ record }) => record.title.eq("open").and(record.billingNotes.isSet());

test("RFC 38 rule 20: every ticket means also those that the giver cannot read, unless the role only reads tickets", () => {
  const read = (name: string, where?: Asked) => allow(`${name}.read`, rule({ ...(where && { where }) }));
  const isBig: Asked = ({ record }) => record.customer.title.eq("big");
  const [all, open, customers, mine] = [
    ...[read("ticket"), read("ticket", isOpen)],
    ...[read("customer"), read("customer", isMine)],
  ] as [Grant, Grant, Grant, Grant];
  const inCheck = changing({ where: isOpen, check: isOpenAndBilled });
  const cases: readonly [has: readonly Grant[], given: Grant, isHeld: boolean, must?: string][] = [
    [[changing({}), all, mine], changing({ where: isBig }), false],
    [[changing({}), open], changing({ where: isBilled }), false],
    [[changing({ where: isOpen }), open], inCheck, false],
    [[all, mine], reading(isBig), false],
    [[all, customers], reading(isBig), true],
    [[open], reading(isOpenAndBilled), true],
    // A restriction on reading hides tickets as well.
    [[changing({}), all], changing({ where: isBilled }), false, "ticket.read"],
    [[changing({}), all], changing({ where: isBilled }), true, "ticket.update"],
    [[all, customers], reading(isBig), false, "customer.read"],
    [[all], reading(isBilled), true, "ticket.read"],
  ];
  for (const [index, [lead, given, isHeld, right]] of cases.entries()) {
    const must = right && { "c.ts must": defineRestriction(right, { must: isMine as never, message: "Not yours" }) };
    const access = accessIn({
      ...{ "b.ts lead": defineRole("lead", { grants: lead }), "b.ts given": defineRole("given", { grants: [given] }) },
      ...(must || {}),
    });
    const count = access.missingFor(["lead"], "given")?.length;
    assert.equal(count, isHeld ? 0 : 1, `case ${index}`);
  }
});
