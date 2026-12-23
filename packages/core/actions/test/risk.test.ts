import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { makeCatalog } from "@unpublished/actions";
import { defineAction, flag, money, target, text } from "@unpublished/contracts";
import { model } from "./fixtures/helpdesk-model.ts";
import { least, run } from "./support/good-catalog.ts";

const some = "0190a5b2-7c1e-7d3a-9f00-0123456789ab";
const mark = "s3cret";
const actionsOf = (...changes: object[]) => {
  const definitions = changes.map((change) => ({ ...least, ...change }));
  const outcome = makeCatalog(model, [{ owner: "app", definitions }]);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.actions;
};
const answer = (level: string, failed = false) => ({ ok: true, level, failed });
/** What `riskOf` says of an action with this risk, in the collection of `name`. */
const levelBy = (risk: unknown, name = "ticket.test") => actionsOf({ name, risk }).riskOf(name, {});
const throwing = (error: unknown) => () => {
  throw error;
};

// biome-ignore lint/suspicious/noThenProperty: a hostile answer is what is tested.
const withThen = (holder: object, then: PropertyDescriptor) => Object.defineProperty(holder, "then", then);

const seen: unknown[] = [];
const reply = defineAction("ticket.reply", {
  summary: "Add a reply to a ticket",
  input: { ticket: target("ticket"), body: text({ required: true }), internal: flag() },
  output: {},
  writes: ["message"],
  risk: ({ input }) => {
    seen.push(input);
    return input.internal ? "low" : "risky";
  },
  run,
});

test("S-022.3 a function gives the level from the input that the action would get", () => {
  const { riskOf } = actionsOf(reply);
  const given = { ticket: some, body: "Hello" };
  assert.deepEqual(riskOf("ticket.reply", { ...given, internal: true }), answer("low"));
  assert.deepEqual(riskOf("ticket.reply", given), answer("risky"));
  assert.deepEqual(riskOf("ticket.reply", { ...given, internal: undefined }), answer("risky"));
  const without = { ...given, internal: false };
  assert.deepEqual(seen, [{ ...given, internal: true }, without, without]);
});

test("S-022.3 with a fault in the input there is no level, and the function is not called", () => {
  const { riskOf } = actionsOf(reply);
  const before = seen.length;
  assert.deepEqual(riskOf("ticket.reply", { ticket: some, body: "Hello", internal: "false" }), {
    ...{ ok: false, code: "input.invalid", more: false },
    faults: [{ field: "internal", message: "Expected: true or false." }],
  });
  for (const name of ["ticket.none", "constructor"]) {
    assert.deepEqual(riskOf(name, {}), { ok: false, code: "action.unknown" });
  }
  assert.equal(seen.length, before);
});

test("S-022.3 whatever is no level is forbidden, and says nothing of the error", async () => {
  const unhandled: unknown[] = [];
  const listen = (error: unknown) => unhandled.push(error);
  process.on("unhandledRejection", listen);
  const badThen = withThen({}, { get: throwing(new Error(mark)) });
  const badMessage = Object.defineProperty({}, "message", { get: throwing(new Error(mark)) });
  const answers = [undefined, null, "high", "LOW", "low ", "constructor", ["low"], new String("low"), badThen];
  const cases = [
    ...answers.map((value) => () => value),
    ...[new Error(mark), null, badMessage].map(throwing),
    async () => "low",
    async () => throwing(new Error(mark))(),
    // Its own `then` hides that it fails.
    () => withThen(Promise.reject(new Error(mark)), { value: throwing(new Error(mark)) }),
  ];
  for (const [index, risk] of cases.entries()) {
    assert.deepEqual(levelBy(risk), answer("forbidden", true), `case ${index}`);
  }
  await setImmediate();
  process.off("unhandledRejection", listen);
  assert.deepEqual(unhandled, []);
});

test("RFC 14 rule 49: the function gets a frozen copy, once for each question", () => {
  const changes: ((input: { price: { amount: string }; more?: string }) => unknown)[] = [
    (input) => (input.price.amount = "0.00"),
    (input) => (input.more = "x"),
  ];
  for (const change of changes) {
    let calls = 0;
    const risk = ({ input }: { input: { price: { amount: string } } }) => {
      calls += 1;
      change(input);
      return "low";
    };
    const { riskOf, checkInput } = actionsOf({
      input: { price: money({ default: { amount: "1.00", currency: "EUR" } }) },
      risk,
    });
    const given = { price: { amount: "5.00", currency: "EUR" } };
    assert.deepEqual(riskOf("ticket.test", given), answer("forbidden", true));
    assert.deepEqual(riskOf("ticket.test", {}), answer("forbidden", true));
    assert.equal(calls, 2);
    given.price.amount = "6.00";
    assert.deepEqual(checkInput("ticket.test", given), { ok: true, values: given });
    assert.deepEqual(checkInput("ticket.test", {}), {
      ok: true,
      values: { price: { amount: "1.00", currency: "EUR" } },
    });
  }
});

test("S-022.3 in a global collection low becomes risky, and forbidden stays", () => {
  const cases: [risk: unknown, expected: object][] = [
    ["low", answer("risky")],
    [() => "low", answer("risky")],
    ["risky", answer("risky")],
    ["forbidden", answer("forbidden")],
    [() => "forbidden", answer("forbidden")],
    [throwing(new Error(mark)), answer("forbidden", true)],
  ];
  for (const [risk, expected] of cases) {
    assert.deepEqual(levelBy(risk, "plan.test"), expected);
  }
  const { riskOf } = actionsOf();
  assert.deepEqual(riskOf("plan.create", { name: "Gold" }), answer("risky"));
  assert.deepEqual(riskOf("ticket.delete", { id: some }), answer("risky"));
  assert.deepEqual(riskOf("ticket.wait", { id: some }), answer("low"));
  assert.deepEqual(riskOf("plan.restore", { id: some }), answer("risky"));
  assert.deepEqual(riskOf("ticket.restore", { id: some }), answer("low"));
});

test("S-049.3 restoring takes no version", () => {
  const { riskOf } = actionsOf();
  for (const version of ["version", "expectedEditVersion"]) {
    const outcome = riskOf("ticket.restore", { id: some, [version]: 7 });
    assert.ok(!outcome.ok && outcome.code === "input.invalid", version);
    assert.deepEqual(
      outcome.faults.map((fault) => fault.field),
      [version],
    );
  }
});

test("RFC 14 rule 12: a later change of the definition does not change the level", () => {
  const definition = { ...least, risk: (): string => "forbidden" };
  const outcome = makeCatalog(model, [{ owner: "app", definitions: [definition] }]);
  assert.ok(outcome.ok);
  definition.risk = () => "low";
  assert.deepEqual(outcome.actions.riskOf("ticket.test", {}), answer("forbidden"));
});

test("S-022.3 the level does not say what an action deletes: the catalog does", () => {
  const { riskOf, catalog } = actionsOf({ writes: ["ticket"] });
  assert.deepEqual(riskOf("ticket.test", {}), answer("low"));
  assert.deepEqual(catalog.find(({ name }) => name === "ticket.test")?.deletes, ["ticket"]);
});
