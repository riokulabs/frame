// RFC 24 rules 6, 42 and 57 and RFC 27 rule 15 on a server: a record can point to a member, and shows nothing about them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { DataError, RaisedDataError } from "../../src/save/save.ts";
import { engine } from "../support/database.ts";
import { anaId } from "./support/desk.ts";
import { ben, by, memberDesk, nobody, theirs, tom, userOf } from "./support/members.ts";

const notFound =
  (...fields: string[]) =>
  (error: unknown) => {
    assert.deepEqual(
      error,
      new RaisedDataError("data.not_found", "There is no such record, or you may not see it.", fields),
    );
    return true;
  };
const notHere = notFound("assignee");
const unavailable = { unavailable: true };
const secrets = ["email", "address", "user", "userId", "user_id", "kind", "state"];
const failureOf = async (asked: Promise<unknown>) => {
  const error = await asked.then(
    () => assert.fail("This was answered."),
    (reason: unknown) => reason,
  );
  assert.ok(error instanceof DataError, inspect(error));
  return JSON.stringify([error.code, error.message, error.fields]);
};

test(`${engine}: (S) RFC 50 rule 7: without the right to the name, no answer has it and no question can use it`, async (t) => {
  const { make, find } = await memberDesk(t);
  await make({ title: "Printer", assignee: tom });
  const bearers = by("without-names");
  const isTom = { field: "name", op: "eq", value: "Tom" };
  const answers = [await find({ from: "core.member" }, bearers), await find({ include: { assignee: {} } }, bearers)];
  assert.equal(answers[0]?.length, 3);
  assert.doesNotMatch(inspect(answers, { depth: null, showHidden: true }), /Tom|Ana\b/);
  // RFC 27 rule 13: refused, so the number of answers tells nothing either.
  const questions = [isTom, { not: isTom }].flatMap((where) => [
    { from: "core.member", where },
    { where: { relation: "assignee", some: where } },
  ]);
  for (const question of questions) {
    await assert.rejects(find(question, bearers), { code: "access.field_not_readable" }, JSON.stringify(question));
  }
  await assert.rejects(find({ from: "core.member" }, by("without-members")), { code: "access.denied" });
});

test(`${engine}: (S) nothing that is given or refused has the user, the kind or the state of a member`, async (t) => {
  const { make, get, find } = await memberDesk(t);
  const id = await make({ title: "Printer", assignee: ben });
  const answers = [await get(id), await find({}), await find({ include: { assignee: {} } })];
  const refusals = [await failureOf(make({ assignee: theirs }))];
  const questions: ((name: string) => object)[] = [
    (name) => ({ include: { assignee: { select: [name] } } }),
    (name) => ({ where: { relation: "assignee", some: { field: name, op: "isEmpty" } } }),
    (name) => ({ from: "core.member", select: [name] }),
  ];
  for (const question of questions) {
    const unknown = await failureOf(find(question("nothing")));
    refusals.push(unknown);
    for (const secret of secrets) {
      assert.equal(await failureOf(find(question(secret))), unknown, secret);
    }
  }
  const told = inspect([answers, refusals], { depth: null, showHidden: true });
  for (const secret of [...Object.values(userOf), "person", "suspended", ...secrets]) {
    assert.doesNotMatch(told, new RegExp(`\\b${secret}\\b`), secret);
  }
});

test(`${engine}: (S) a member who may not be read, one of another workspace and an unknown one look the same`, async (t) => {
  const { make, get, find, everything } = await memberDesk(t);
  const id = await make({ title: "Printer", assignee: tom });
  const before = await everything();
  for (const name of ["ticket.create", "ticket.import"]) {
    for (const assignee of [tom, theirs, nobody]) {
      await assert.rejects(make({ assignee }, by("without-members"), name), notHere, assignee);
    }
    for (const assignee of [theirs, nobody]) {
      await assert.rejects(make({ assignee }, by("agent"), name), notHere, assignee);
    }
    // Each of several who ask has to be allowed.
    await assert.rejects(make({ assignee: tom }, by("agent", "without-members"), name), notHere);
  }
  assert.deepEqual(await everything(), before);
  for (const bearers of [by("without-members"), by("agent", "without-members"), by("only-self")]) {
    assert.deepEqual((await get(id, bearers)).assignee, unavailable);
    for (const question of [{}, { include: { assignee: {} } }]) {
      assert.partialDeepStrictEqual(await find(question, bearers), [{ id, assignee: unavailable }]);
    }
  }
});

test(`${engine}: (S) a right that goes by the member who asks`, async (t) => {
  const { make, find, get } = await memberDesk(t);
  const own = await make({ title: "own", assignee: anaId }, by("only-self"));
  await assert.rejects(make({ assignee: tom }, by("only-self")), notHere);
  assert.equal((await get(own, by("only-self"))).assignee, anaId);
  await assert.rejects(make({ assignee: tom }, by("creates-own")), { code: "access.denied" });
  await make({ title: "mine", assignee: anaId }, by("creates-own"));
  await make({ title: "his", assignee: tom });
  await make({ title: "free" });
  const titles = async (...asked: Parameters<typeof find>) => (await find(...asked)).map(({ title }) => title);
  assert.deepEqual(await titles({}, by("own-tickets")), ["own", "mine"]);
  assert.deepEqual(await titles({ where: { field: "assignee", op: "eq", value: anaId } }), ["own", "mine"]);
  const isHis = { field: "assignee", op: "eq", value: tom };
  const throughHim = { relation: "assignee", some: { field: "id", op: "eq", value: tom } };
  assert.deepEqual(await titles({ where: throughHim }), ["his"]);
  // RFC 21 rules 16 and 17: neither a filter nor its opposite tells of a member who may not be read.
  for (const where of [isHis, throughHim]) {
    assert.deepEqual(await titles({ where }, by("only-self")), []);
    assert.deepEqual(await titles({ where: { not: where } }, by("only-self")), ["own", "mine", "free"]);
  }
  const isFree = { field: "assignee", op: "isEmpty" };
  assert.deepEqual(await titles({ where: isFree }, by("only-self")), ["free"]);
  assert.deepEqual(await titles({ where: { not: isFree } }, by("only-self")), ["own", "mine"]);
});

test(`${engine}: (S) rule 53: an action can name a member, and one who is hidden, elsewhere or unknown is missing`, async (t) => {
  const { load, missing } = await memberDesk(t);
  const named = (id: string, readers = by("agent")) => ({ collection: "core.member", id, readers });
  const all = [tom, theirs, ben, nobody, "no ID"].map((id) => named(id));
  assert.deepEqual(
    await missing([...all, named(tom, by("without-members")), named(tom, by("only-self"))]),
    [1, 3, 4, 5, 6],
  );
  // One of them changes members, so they are locked first.
  for (const name of ["ticket.greet", "ticket.promote"]) {
    await load([named(tom), named(ben)], name);
    for (const one of [named(theirs), named(nobody), named("no ID"), named(tom, by("without-members"))]) {
      await assert.rejects(load([one], name), notFound(), `${name} ${one.id}`);
    }
  }
});
