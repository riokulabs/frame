// RFC 24 rules 5, 9, 22, 23, 26 and 42: what is refused before anything is written. The session of these tests has no server.
import assert from "node:assert/strict";
import { test } from "node:test";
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
    for (const status of ["approved", "fresh", "st_new", null]) {
      const expected = "status: Expected: no value, only its actions.";
      assert.deepEqual(await refusal({ title: "a", status }, acting), ["input.invalid", ["status"], expected]);
    }
    const counted = await refusal({ number: 7 }, { bearers: [member("writer")], ...fromCode }, "invoice");
    assert.deepEqual(counted, ["input.invalid", ["number"], "number: Expected: no value, it is counted."]);
  }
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
  const [id, customer] = ["019b0000-0000-7000-8000-000000000001", "019b0000-0000-7000-8000-000000000002"];
  for (const value of [customer, { unavailable: true }, "marked"]) {
    await assert.rejects(create({ title: "a", customer: value }), later);
  }
  await assert.rejects(create({}, "invoice"), later);
  const tickets = data("ticket");
  await assert.rejects(tickets.get(id), later);
  await assert.rejects(tickets.update(id, { title: "b" }, { version: 1 }), later);
  await assert.rejects(tickets.add(id, { title: 1 }), later);
  await assert.rejects(save.load([{ collection: "ticket", id, readers: [] }]), later);
  await assert.rejects(save.end([{ name: "ticket.closed", record: id, part: 0 }]), later);
  await assert.rejects(create({ title: "a" }), /has ended/);
});

test("RFC 24 rule 42: a table of the framework and a collection of the core cannot be named", () => {
  const { data } = withoutServer();
  for (const name of ["sys_record", "sys_commit", "nothing", "__proto__"]) {
    assert.throws(() => data(name), /There is no such collection/);
  }
  assert.throws(() => data("core.member"), /Only the actions of the core/);
});

test("an action cannot end while a record is still being made, because its history would not have it", async () => {
  const { save, create } = withoutServer();
  const forgotten = assert.rejects(create({ title: "a" }));
  await assert.rejects(save.end([]), /Write await before each call/);
  await forgotten;
});
