// RFC 24 rules 5, 9, 22, 23, 26 and 42: what is refused before anything is written. The session of these tests has no server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Decimal, Money } from "@unpublished/contracts";
import { DataError } from "../../src/save/save.ts";
import { type Acting, idOf, member, system, withoutServer } from "./support/desk.ts";

/** Gives the code, the fields and the text of the refusal. */
async function refusal(values: object, acting?: Acting, collection?: string) {
  const error: unknown = await withoutServer(acting)
    .create(values, collection)
    .then(() => assert.fail("It was made."))
    .catch((reason: unknown) => reason);
  assert.ok(error instanceof DataError, String(error));
  return [error.code, error.fields, error.message];
}
const denied = ["access.denied", [], "You may not do this."];
const fromCode = { part: { name: "ticket.import" } };

test("(S) nobody can give a value that the framework writes, a state, or a name that is no field", async () => {
  const names = ["workspaceId", "version", "createdBy", "createdAt", "updatedAt", "updatedBy", "edit_version"];
  const odd = ["__proto__", "constructor", "toString", 'x"; drop table ticket; --', "customer_id"];
  for (const acting of [{}, fromCode]) {
    for (const name of [...names, ...odd]) {
      const values = JSON.parse(`{ "title": "a", ${JSON.stringify(name)}: "marked" }`);
      const [code, fields, message] = await refusal(values, acting);
      assert.deepEqual([code, fields], ["input.invalid", [name]]);
      assert.doesNotMatch(String(message), /marked/);
    }
  }
  // From code it is a mistake of whoever wrote that (RFC 24 rule 20).
  const [own, counted] = ["ticket.status. It changes only by its transitions.", "invoice.number. It is counted."];
  for (const status of ["approved", "fresh", "st_new", null]) {
    const expected = "status: Expected: no value, only its actions.";
    assert.deepEqual(await refusal({ title: "a", status }), ["input.invalid", ["status"], expected]);
    const undeclared = ["action.undeclared", [], `Code gives a value for ${own}`];
    assert.deepEqual(await refusal({ title: "a", status }, fromCode), undeclared);
  }
  const written = await refusal({ number: 7 }, { ...fromCode, bearers: [member("writer")] }, "invoice");
  assert.deepEqual(written, ["action.undeclared", [], `Code gives a value for ${counted}`]);
  const asked = { bearers: [member("writer")], part: { name: "invoice.create" } };
  const expected = "number: Expected: no value, it is counted.";
  assert.deepEqual(await refusal({ number: 7 }, asked, "invoice"), ["input.invalid", ["number"], expected]);
});

test("RFC 24 rules 22, 23 and 26: all wrong values are named at once, and none is shown", async () => {
  const values = { id: "marked", title: "", priority: null, team: "marked".repeat(9), secret: 1 };
  assert.deepEqual(await refusal(values), [
    ...["input.invalid", ["id", "title", "priority", "team", "secret"]],
    "id: Expected: an ID of version 7: 8, 4, 4, 4 and 12 digits from 0 to f in small letters, with hyphens between. " +
      "title: Expected: a text that is not empty. priority: Expected: a value that is not null. " +
      "team: Expected: a text of at most 20 characters. secret: Expected: a text.",
  ]);
  assert.deepEqual(await refusal({}), ["input.invalid", ["title"], "title: Expected: a value."]);
  const ofVersion4 = idOf(1).replace("-7000-", "-4000-");
  assert.deepEqual((await refusal({ title: "a", id: ofVersion4 })).slice(0, 2), ["input.invalid", ["id"]]);
});

test("(S) who may not create hears the same for every content and every ID, before either is looked at", async () => {
  const contents = [{}, { title: "a" }, { title: "a", id: "wrong" }, { wrong: 1 }, { title: "a", status: "approved" }];
  for (const bearers of [[member("reader")], [member()], [], [member("writer"), system("reader")]]) {
    for (const values of contents) {
      assert.deepEqual(await refusal(values, { bearers }), denied);
    }
  }
  // Nobody in the list, although the definition of the action declares what it writes.
  for (const values of contents) {
    assert.deepEqual(await refusal(values, { bearers: [], ...fromCode }), denied);
  }
});

test("RFC 24 rule 5: the new record has to meet the condition of the grant, for each who asks", async () => {
  const ofSupport = member("of-support");
  assert.deepEqual(await refusal({ title: "a", team: "sales" }, { bearers: [ofSupport] }), denied);
  assert.deepEqual(await refusal({ title: "a" }, { bearers: [ofSupport] }), denied);
  assert.deepEqual(await refusal({ title: "a", team: "sales" }, { bearers: [member("writer"), ofSupport] }), denied);
});

test("(S) a field that the grant of one of them does not cover is named", async () => {
  const both = [member("writer"), system("without-secret")];
  for (const bearers of [[member("without-secret")], both]) {
    const answer = await refusal({ title: "a", secret: "marked", priority: "low" }, { bearers });
    assert.deepEqual(answer, ["access.field_denied", ["priority", "secret"], "You may not write this field."]);
  }
});

test("(S) a restriction holds for everybody, also where the action declares what it writes", async () => {
  const restricted = ["access.restricted", [], "No ticket is called closed."];
  for (const acting of [{}, fromCode, { ...fromCode, bearers: [member()] }, { bearers: [system("writer")] }]) {
    assert.deepEqual(await refusal({ title: "closed" }, acting), restricted);
  }
});

test("what is not built yet throws, and is not left out without a word", async () => {
  const { save, data, create } = withoutServer();
  const later = /cannot do this yet/;
  const id = "019b0000-0000-7000-8000-000000000001";
  const tickets = data("ticket");
  await assert.rejects(tickets.add(id, { title: 1 }), later);
  await save.end([]);
  await assert.rejects(create({ title: "a" }), /has ended/);
});

test("RFC 24 rule 42: a table of the framework cannot be named", () => {
  const { data } = withoutServer();
  for (const name of ["sys_record", "sys_commit", "nothing", "__proto__"]) {
    assert.throws(() => data(name), /There is no such collection/);
  }
});

test("(S) RFC 50 rule 13: only core.member.update that the request itself named changes a member", async () => {
  const open = (part: object, name = "core.member") => withoutServer({ part }).data(name);
  const change = (part: object) => open(part).update("019b0000-0000-7000-8000-000000000001", { name: "Mallory" });
  const refused = { name: "TypeError", message: "Only the actions of the core change core.member." };
  // This one gets further, to a database that is not there.
  await assert.rejects(
    change({ name: "core.member.update", asked: true }),
    (error: Error) => error.message !== refused.message,
  );
  for (const part of [
    { name: "core.member.update", asked: false }, // As if an action had called it.
    { name: "ticket.update", asked: true },
    { name: "core.member.read", asked: true },
    { name: "csat.member", asked: false },
  ]) {
    await assert.rejects(change(part), refused, part.name);
  }
  assert.throws(() => open({ name: "sys_member.update", asked: true }, "sys_member"), /There is no such collection/);
});

test("an action cannot end while a record is still being made, because its history would not have it", async () => {
  const { save, create } = withoutServer();
  const forgotten = assert.rejects(create({ title: "a" }));
  await assert.rejects(save.end([]), /Write await before each call/);
  await forgotten;
});

test("(S) nothing that only looks like a calculated amount is one, and none of its code runs", async () => {
  const acting = { bearers: [member("writer")], part: { name: "sample.create" } };
  const plain = { amount: "1", currency: "EUR" };
  const money = Money.from(plain);
  let ran = 0;
  const runs = () => {
    ran += 1;
    return "1";
  };
  class Looks {
    readonly amount = "1";
    readonly currency = "EUR";
    toJSON = runs;
    toString = runs;
  }
  const watching = { get: runs, getOwnPropertyDescriptor: () => assert.fail(), ownKeys: () => assert.fail() };
  const fees = {
    "a class of one's own": new Looks(),
    "the prototype of a real one": Object.create(Object.getPrototypeOf(money), Object.getOwnPropertyDescriptors(plain)),
    "a toJSON of its own": { ...plain, toJSON: runs },
    "a getter": Object.defineProperty({ ...plain }, "amount", { get: runs, enumerable: true }),
    "a real one behind a proxy": new Proxy(money, watching as never),
    "a Decimal": Decimal.from("1"),
  };
  for (const [name, fee] of Object.entries(fees)) {
    const [code, fields] = await refusal({ fee }, acting, "sample");
    assert.deepEqual([code, fields], ["input.invalid", ["fee"]], name);
  }
  assert.deepEqual((await refusal({ rate: money }, acting, "sample")).slice(0, 2), ["input.invalid", ["rate"]]);
  // More digits before the point than the field has: rounding would not help.
  const large = Decimal.from("10000.005");
  assert.deepEqual((await refusal({ rate: large }, acting, "sample")).slice(0, 2), ["input.invalid", ["rate"]]);
  assert.equal(ran, 0);
});
