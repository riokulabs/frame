// What `ctx.data` refuses before anything reaches a server (RFC 27 rules 46, 47, 49 and 50).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Principal } from "@unpublished/access";
import { both, all as everything, gt, lt, oneOf, type RecordValues, startsWith, today } from "@unpublished/contracts";
import { isTooManyRecords } from "../../src/find/answer-size.ts";
import { idOf, member, system, withoutServer } from "../save/support/desk.ts";

const dataFor = (...bearers: Principal[]) => withoutServer({ bearers }).data;
const all = dataFor(member("writer"));
const says = (message: string) => (error: unknown) =>
  error instanceof TypeError && error.message.startsWith(message) ? true : assert.fail(String(error));
const is = (field: string, value: unknown) => ({ field, op: "eq", value });
const denied = { code: "access.denied" };
const certain = { certain: true };

test("rule 46: a key that is there with `undefined`, at any depth, is named with its place", async () => {
  const cases = [
    [{ where: undefined }, "where is undefined"],
    [{ from: undefined }, "from is undefined"],
    [{ where: is("title", undefined) }, "where.value is undefined"],
    [{ where: { and: [is("title", "a"), { not: is("team", undefined) }] } }, "where.and[1].not.value is undefined"],
    [{ where: { field: "title", op: "in", value: ["a", undefined] } }, "where.value[1] is undefined"],
    [{ where: { relation: "customer", some: undefined } }, "where.some is undefined"],
    [{ include: { customer: { select: undefined } } }, "include.customer.select is undefined"],
  ] as const;
  for (const [question, message] of cases) {
    await assert.rejects(all("ticket").find(question as object), says(message), message);
  }
  // One that holds itself is refused by the limits, and does not hang.
  const endless: { not?: unknown } = {};
  endless.not = endless;
  await assert.rejects(all("ticket").find({ where: endless }), { code: "data.query_too_large" });
});

test("`each` asks for fewer records only where that helps, and not for a condition that is too large", async () => {
  const mayHelp = (question: object) =>
    all("ticket")
      .page({ limit: 200, ...question })
      .then(() => assert.fail("It was answered."), isTooManyRecords);
  const endless: { not?: unknown } = {};
  endless.not = endless;
  assert.equal(await mayHelp({ where: endless }), false);
  const theirs = { customer: { include: { tasks: { limit: 200 } } } };
  assert.equal(await mayHelp({ include: theirs }), true);
  assert.equal(await mayHelp({ include: theirs, where: endless }), false);
});

test("(S) rule 46: `from` is refused, and what is no question finds nothing", async () => {
  for (const from of ["customer", "ticket"]) {
    await assert.rejects(all("ticket").find({ from } as object), says("from: leave it out."));
  }
  for (const question of [undefined, null, "ticket", [], new Map()]) {
    await assert.rejects(
      all("ticket").find(question as unknown as object),
      says("Expected: an object with what to find"),
    );
  }
  await assert.rejects(all("ticket").page({ after: "mark", limit: 5 }), { code: "data.page_mark_invalid" });
  for (const question of [{}, { limit: undefined }, { offset: 5 }]) {
    await assert.rejects(all("ticket").page(question as { limit: number }), says('limit: "page" needs one'));
  }
  // What `each` and `find` decide by themselves, and what would otherwise count as an empty question.
  for (const name of ["limit", "after", "offset", "count"]) {
    assert.throws(() => all("ticket").each({ [name]: 5 }), says(`${name}: leave it out.`));
    // A limit that is undefined was meant as one, so it must not give everything.
    for (const value of [5, undefined]) {
      await assert.rejects(all("ticket").find({ [name]: value }), says(`${name}: leave it out.`));
    }
  }
  for (const question of [undefined, null, "ticket", [], new Map()]) {
    assert.throws(
      () => all("ticket").each(question as unknown as object),
      says("Expected: an object with what to find"),
    );
  }
});

test("rules 47 and 50: `findOne` and `exists` need a value for each field, and at least one", async () => {
  const { findOne, exists } = all("ticket");
  const cases = [
    [{}, "Expected: an object with a value for at least one field."],
    [undefined, "Expected: an object with a value for at least one field."],
    [null, "Expected: an object with a value for at least one field."],
    [[], "Expected: an object with a value for at least one field."],
    [{ secret: undefined }, "secret is undefined."],
    [{ title: "a", secret: undefined }, "secret is undefined."],
    [{ title: "a", secret: null }, "secret: null is no value"],
  ] as const;
  for (const [values, message] of cases) {
    await assert.rejects(findOne(values as RecordValues), says(message), message);
    await assert.rejects(exists(values as RecordValues), says(message), message);
  }
});

test("rule 49: a wrong second argument is refused, because it would give a wrong none", async () => {
  for (const options of [{ certian: true }, { certain: "yes" }, { certain: undefined }, true, null]) {
    await assert.rejects(all("ticket").find({}, options as object), TypeError, JSON.stringify(options));
    await assert.rejects(all("ticket").findOne({ title: "a" }, options as object), TypeError);
  }
});

test("(S) rules 49 and 50: who may not read everything is refused before anybody looks, whatever is hidden", async () => {
  const title = { title: "a" };
  const customer = { customer: idOf(1) };
  const cases = [
    ["a grant with a condition", [member("reader-of-support")], "ticket", title],
    ["only one of two bearers", [member("reader"), member("reader-of-support")], "ticket", title],
    ["the other one of two", [member("reader-of-support"), system("reader")], "ticket", title],
    ["a field that may not be read", [member("without-secret")], "ticket", { secret: "a" }],
    ["every ticket, but no customer", [member("reader")], "ticket", customer],
    ["a restriction that hides nothing now", [member("note-reader")], "note", { label: "new" }],
    ["no grant at all", [member("tasker")], "ticket", title],
  ] as const;
  for (const [name, bearers, collection, values] of cases) {
    const { find, findOne, exists } = dataFor(...bearers)(collection);
    const [[field, value] = ["", ""]] = Object.entries(values);
    await assert.rejects(exists(values), denied, name);
    await assert.rejects(findOne(values, certain), denied, name);
    await assert.rejects(find({ where: { not: is(field, value) } }, certain), denied, name);
  }
});

test("(S) rule 49: each collection that a question brings along or sorts by counts too", async () => {
  // Every task, but only the customers in the north.
  const { find } = dataFor(member("task-editor-in-north"))("task");
  await assert.rejects(find({ include: { customer: {} } }, certain), denied);
  await assert.rejects(find({ sort: ["customer.name"] }, certain), denied);
});

test("(S) a short condition is refused as its long form is, whoever asks, and with `certain` too", async () => {
  const codeOf = (asked: Promise<unknown>): Promise<string> =>
    asked.then(
      () => assert.fail("There is no server here."),
      ({ code }) => code ?? "asks the server",
    );
  const cases = [
    ["may not read the field", member("without-secret"), "secret", "a", "access.field_not_readable"],
    ["sees some tickets", member("reader-of-support"), "title", "a", "asks the server"],
    ["may read no ticket", member("tasker"), "title", "a", "access.denied"],
    ["may read everything", member("writer"), "title", "a", "asks the server"],
    ["no such field", member("writer"), "titel", "a", "input.invalid"],
    ["no such option", member("writer"), "priority", "urgent", "input.invalid"],
  ] as const;
  for (const [name, bearer, field, value, expected] of cases) {
    const { find } = dataFor(bearer)("ticket");
    for (const options of [{}, certain]) {
      const short = await codeOf(find({ where: { [field]: value } }, options));
      assert.equal(short, await codeOf(find({ where: is(field, value) }, options)), name);
      assert.ok(options === certain || short === expected, `${name}: ${short}`);
    }
  }
});

test("(S) no condition that was forgotten or came in as JSON finds everything, and none is a comparison", async () => {
  const { find, each } = all("ticket");
  const byEach = (where: unknown) => Array.fromAsync(each({ where }));
  const noObject = { code: "input.invalid", message: /^where: Expected: an object/ };
  for (const where of [{}, [], null, "open", 5, lt("m"), today(), everything(), new Map([["title", "a"]])]) {
    await assert.rejects(find({ where }), noObject, String(where));
    await assert.rejects(byEach(where), noObject, String(where));
  }
  const says = (message: string) => ({ name: "TypeError", message: new RegExp(`^${message}`) });
  for (const ask of [(where: unknown) => find({ where }), byEach]) {
    await assert.rejects(ask({ title: undefined }), says("where.title is undefined"));
    await assert.rejects(ask({ title: null }), says("title: null is no value"));
    // As a request can send it in place of a text.
    for (const title of [{ op: "isNotEmpty" }, is("title", "x"), { and: [] }, { not: {} }, ["a"], []]) {
      await assert.rejects(ask({ title }), says("title: an object or a list is no value here"), JSON.stringify(title));
    }
  }
});

test("rule 49: with `certain`, a condition through a relation is a mistake of the code", async () => {
  const { find } = dataFor(member("task-editor"))("task");
  const through = { relation: "customer", some: is("name", "Kim") };
  for (const where of [through, { not: through }, { or: [is("title", "a"), through] }]) {
    await assert.rejects(find({ where }, certain), says('where: with "certain"'));
  }
});

test("(S) an object, a list or a value of another kind is a mistake of the code, so no comparison can come in as JSON", async () => {
  const { findOne, exists, count } = all("ticket");
  const cases = [
    ...[{}, [], ["abc"], { isEmpty: false }, { op: "isEmpty" }, 5, true, today()],
    ...[lt({} as never), lt(5 as never), oneOf(["a", { isEmpty: false } as never]), oneOf("abc" as never)],
    both(startsWith("a"), lt(null as never)),
  ];
  for (const [at, value] of cases.entries()) {
    for (const ask of [findOne, exists, count]) {
      await assert.rejects(ask({ team: "red", title: value }), says("title: "), `${ask.name} ${at}`);
    }
  }
  await assert.rejects(all("sample").count({ count: "5" }), says("count: expected a number."));
  assert.throws(() => both(JSON.parse('{"op":"lt","value":5}'), gt(1)), TypeError);
});

test("(S) a filter or a currency that was forgotten never counts or adds up everything", async () => {
  const { count, findOne } = all("ticket");
  // By its text: without a server, one that is not refused ends with a `TypeError` too.
  const nothing = "Expected: an object with a value for at least one field.";
  for (const values of [undefined, null, {}, []]) {
    await assert.rejects(count(values as never), says(nothing), JSON.stringify(values));
  }
  await assert.rejects(count({ title: undefined }), says("title is undefined."));
  await assert.rejects(count({ title: null }), says("title: null is no value"));
  await assert.rejects(findOne(everything() as never), says(nothing));
  const { sum } = all("sample");
  for (const values of [undefined, null, {}, []]) {
    await assert.rejects(sum("rate", values as never), says(nothing), JSON.stringify(values));
  }
  await assert.rejects(sum("rate", { body: { isEmpty: false } }), says("body: an object or a list is no value here."));
  await assert.rejects(sum(undefined as never), says("Expected as the first argument"));
  const inEuros = { currency: "EUR" };
  await assert.rejects(sum("rate", everything(), inEuros), says("rate: only an amount of money has a currency."));
  for (const [option, value] of [
    ["currency", "EUR"],
    ["certain", true],
  ] as const) {
    await assert.rejects(
      sum("fee", { [option]: value }),
      says(`${option} is an option, and stands behind the filter.`),
    );
  }
  for (const options of [{ currency: undefined }, { curency: "EUR" }, "EUR"]) {
    await assert.rejects(sum("fee", everything(), options as never), TypeError, JSON.stringify(options));
  }
  await assert.rejects(sum("fee", everything(), { currency: undefined } as never), says("currency is undefined."));
});

test("(S) whoever may not read enough is refused before anybody counts, and never gets 0", async () => {
  const cases = [
    ["no grant at all", "tasker", { title: "a" }, {}, "access.denied"],
    [
      "a field that is hidden on some, whatever fits",
      "without-secret",
      { secret: "a" },
      {},
      "access.field_not_readable",
    ],
    ["certain, and some may be hidden", "reader-of-support", { title: "a" }, certain, "access.denied"],
  ] as const;
  for (const [name, role, values, options, code] of cases) {
    await assert.rejects(dataFor(member(role))("ticket").count(values, options), { code }, name);
  }
  await assert.rejects(dataFor(member("tasker"))("ticket").count(), denied);
  for (const priority of ["urgent", oneOf(["low", "urgent"])]) {
    await assert.rejects(all("ticket").count({ priority }), { code: "input.invalid" });
  }
});
