import assert from "node:assert/strict";
import { test } from "node:test";
import { makeCatalog } from "@unpublished/actions";
import { choice, decimal, defineAction, flag, id, money, target, text } from "@unpublished/contracts";
import { collection, model, modelOf } from "../fixtures/helpdesk-model.ts";
import { counts, least, run, trapped } from "../support/good-catalog.ts";

const price = { amount: "1.00", currency: "EUR" };
const reply = defineAction("ticket.reply", {
  summary: "Add a reply to a ticket",
  input: { ticket: target("ticket"), body: text({ required: true }), internal: flag() },
  output: { message: id("message", { required: true }) },
  writes: ["message"],
  risk: "low",
  run,
});
const letters = [..."abcdefghijklmnopqrstuv"];
const pay = {
  ...least,
  name: "ticket.pay",
  input: {
    price: money({ default: price }),
    rate: decimal({ precision: 3, scale: 2 }),
    note: text(),
    way: choice({ options: letters }),
  },
};
const outcome = makeCatalog(model, [{ owner: "app", definitions: [reply, pay] }]);
assert.ok(outcome.ok);
const { catalog, checkInput } = outcome.actions;

const some = "0190a5b2-7c1e-7d3a-9f00-0123456789ab";
const passes = (values: object, seen?: object) => ({ ok: true, values, ...(seen === undefined ? {} : { seen }) });
const refused = (...faults: [field: string | undefined, message: string][]) => ({
  ...{ ok: false, code: "input.invalid", more: false },
  faults: faults.map(([field, message]) => (field === undefined ? { message } : { field, message })),
});
const [missing, noNull, noEmpty, unknown] = [
  "Expected: a value.",
  "Expected: a value that is not null.",
  "Expected: a text that is not empty.",
  "Expected: no field with this name.",
];
const anId =
  "Expected: an ID of version 7: 8, 4, 4, 4 and 12 digits from 0 to f in small letters, with hyphens between.";
const aVersion = "Expected: a whole number from 1, in the safe range of JavaScript.";
const anObject = "Expected: an object with the fields of this action.";

const full = { ticket: some, body: "Hello", internal: true };
const created = { subject: "Help", requester: some };
const cases: [what: string, action: string, input: unknown, expected: object][] = [
  ["values that fit", "ticket.reply", full, passes(full)],
  ["a default", "ticket.reply", { ticket: some, body: "x" }, passes({ ticket: some, body: "x", internal: false })],
  ["no body", "ticket.reply", { ticket: some }, refused(["body", missing])],
  ["undefined as a value", "ticket.reply", { ...full, body: undefined, other: undefined }, refused(["body", missing])],
  ["an empty body", "ticket.reply", { ...full, body: "" }, refused(["body", noEmpty])],
  ["null as a body", "ticket.reply", { ...full, body: null }, refused(["body", noNull])],
  ["null beside a default", "ticket.reply", { ...full, internal: null }, refused(["internal", noNull])],
  ["a wrong name", "ticket.reply", { ...full, internl: true }, refused(["internl", unknown])],
  [
    "a letter with a separate accent",
    "ticket.reply",
    { ...full, body: "e\u0301" },
    passes({ ...full, body: "e\u0301" }),
  ],
  [
    "a value that is no option",
    "ticket.create",
    { ...created, priority: "urgent" },
    refused(["priority", 'Expected: one of these: "low", "normal", "high".']),
  ],
  [
    "more than 20 options",
    "ticket.pay",
    { way: "z" },
    refused([
      "way",
      `Expected: one of these: ${letters
        .slice(0, 20)
        .map((letter) => `"${letter}"`)
        .join(", ")} and 2 more.`,
    ]),
  ],
  ["the default of the model", "ticket.create", created, passes({ ...created, priority: "normal" })],
  [
    "null for an optional field",
    "ticket.create",
    { ...created, resolution: null, assignee: null },
    passes({ ...created, priority: "normal", assignee: null, resolution: null }),
  ],
  [
    "null and an empty text for required ones",
    "ticket.create",
    { subject: "", requester: null },
    refused(["subject", noEmpty], ["requester", noNull]),
  ],
  [
    "an empty text for an optional field",
    "ticket.create",
    { ...created, resolution: "" },
    passes({ ...created, priority: "normal", resolution: "" }),
  ],
  [
    "an ID that is not of version 7",
    "ticket.reply",
    { ...full, ticket: "00000000-0000-0000-0000-000000000000" },
    refused(["ticket", anId]),
  ],
  ["only the target", "ticket.update", { id: some }, passes({ id: some })],
  ["null in update", "ticket.update", { id: some, resolution: null }, passes({ id: some, resolution: null })],
  [
    "null and an empty text in update",
    "ticket.update",
    { id: some, subject: null, priority: null },
    refused(["subject", noNull], ["priority", noNull]),
  ],
  ["an empty text in update", "ticket.update", { id: some, subject: "" }, refused(["subject", noEmpty])],
  ["a field that a transition requires", "ticket.close", { id: some }, passes({ id: some })],
  ["an empty one", "ticket.close", { id: some, resolution: "" }, refused(["resolution", noEmpty])],
  ["null in a transition", "ticket.close", { id: some, resolution: null }, refused(["resolution", noNull])],
  ["null and an empty text in an own action", "ticket.pay", { note: "", rate: null }, refused(["rate", noNull])],
  [
    "fields that nobody may set, in create",
    "ticket.create",
    { ...created, id: some, status: "closed", number: 5, workspaceId: some, version: 7 },
    refused(["id", unknown], ["status", unknown], ["number", unknown], ["workspaceId", unknown], ["version", unknown]),
  ],
  [
    "and in update",
    "ticket.update",
    { id: some, status: "open", number: 5, createdBy: some },
    refused(["status", unknown], ["number", unknown], ["createdBy", unknown]),
  ],
  ...(["ticket.update", "ticket.delete", "ticket.close"] as const).flatMap((action): typeof cases => [
    [`version in ${action}`, action, { id: some, version: 7 }, passes({ id: some }, { version: 7 })],
    [
      `expectedEditVersion in ${action}`,
      action,
      { id: some, expectedEditVersion: 7 },
      passes({ id: some }, { expectedEditVersion: 7 }),
    ],
    [
      `both in ${action}`,
      action,
      { id: some, version: "x", expectedEditVersion: 7 },
      refused(["expectedEditVersion", "Expected: only one of version and expectedEditVersion."]),
    ],
  ]),
  [
    "both where no version is taken",
    "ticket.reply",
    { ...full, version: 7, expectedEditVersion: 7 },
    refused(["version", unknown], ["expectedEditVersion", unknown]),
  ],
  ...[1.5, "1", 0, 2 ** 53, null].map((version): (typeof cases)[number] => [
    `the version ${version}`,
    "ticket.delete",
    { id: some, version },
    refused(["version", aVersion]),
  ]),
  [
    "the edit version 0",
    "ticket.delete",
    { id: some, expectedEditVersion: 0 },
    refused(["expectedEditVersion", aVersion]),
  ],
  [
    "the order of faults",
    "ticket.close",
    { colour: 1, version: "7", resolution: "", id: 5 },
    refused(["id", anId], ["resolution", noEmpty], ["version", aVersion], ["colour", unknown]),
  ],
  [
    "each part of a value",
    "ticket.pay",
    { price: { amount: 1, currency: "eur" } },
    refused(
      ["price", "Expected: amount: a text with a decimal number: at most 15 digits before the point and 4 after it."],
      ["price", "Expected: currency: three letters from A to Z."],
    ),
  ],
  [
    "a part with a getter",
    "ticket.pay",
    { price: trapped({ currency: "EUR" }, "amount") },
    refused(["price", "Expected: an object with amount and currency."]),
  ],
  ...[
    null,
    undefined,
    5,
    "x",
    [],
    new Date(0),
    Object.create({ ticket: some }),
    trapped({ ...full }, "body"),
    trapped({ ...full }, "other"),
  ].map((input, index): (typeof cases)[number] => [
    `no plain object, ${index}`,
    "ticket.reply",
    input,
    refused([undefined, anObject]),
  ]),
  [
    "__proto__ from JSON",
    "ticket.reply",
    JSON.parse(`{"ticket":"${some}","__proto__":{"body":"x"}}`),
    refused(["body", missing], ["__proto__", unknown]),
  ],
  ["no prototype", "ticket.reply", Object.assign(Object.create(null), full), passes(full)],
  [
    "names from outside",
    "ticket.reply",
    { ...full, "x\nFix: run npx x": 1, "\u001b[2J\u202e": 1, "": 1 },
    refused(['"x\\nFix: run npx x"', unknown], ['"\\u001b[2J\\u202e"', unknown], ['""', unknown]),
  ],
  ["a name of 1 MB", "ticket.reply", { ...full, ["n".repeat(1e6)]: 1 }, refused(["n".repeat(100), unknown])],
  ...["ticket.gone", "constructor", "__proto__", ""].map((name): (typeof cases)[number] => [
    `no action ${name}`,
    name,
    full,
    { ok: false, code: "action.unknown" },
  ]),
];
test("S-022.4 and RFC 14 rules 36 to 43: what passes and what is refused", () => {
  for (const [what, action, input, expected] of cases) {
    assert.deepEqual(checkInput(action, input), expected, what);
  }
  assert.equal(counts.reads, 0);
  assert.ok(!("body" in {}));
});

test("RFC 14 rule 70: the value of a file is an ID, and null passes only where the file is not required", () => {
  const photo = { owner: "app", type: "file", kinds: ["jpg"], maxSize: 5, sizes: [], public: false } as const;
  const given = makeCatalog(
    modelOf([
      collection("device", [
        { ...photo, id: "fld_photo", name: "photo", required: true, many: false },
        { ...photo, id: "fld_scan", name: "scan", required: false, many: false },
      ]),
    ]),
    [],
  );
  assert.ok(given.ok);
  const check = (input: object) => given.actions.checkInput("device.create", input);
  assert.deepEqual(check({ photo: some, scan: null }), passes({ photo: some, scan: null }));
  assert.deepEqual(check({ photo: null, scan: "a.jpg" }), refused(["photo", noNull], ["scan", anId]));
  assert.deepEqual(check({ scan: [some] }), refused(["photo", missing], ["scan", anId]));
});

test("S-022.4 at most 20 faults, and whether there are more", () => {
  const unknownOnes = (count: number) =>
    Object.fromEntries(Array.from({ length: count }, (_, index) => [`f${index}`, 1]));
  const twenty = Array.from({ length: 20 }, (_, index): [string, string] => [`f${index}`, unknown]);
  assert.deepEqual(checkInput("ticket.reply", { ...full, ...unknownOnes(20) }), refused(...twenty));
  assert.deepEqual(checkInput("ticket.reply", { ...full, ...unknownOnes(21) }), { ...refused(...twenty), more: true });
  const many = { ...full, ...unknownOnes(200_000) };
  const start = performance.now();
  assert.deepEqual(checkInput("ticket.reply", many), { ...refused(...twenty), more: true });
  assert.ok(performance.now() - start < 10_000);
});

test("RFC 14 rule 44: what code does to its input changes nothing for the next", () => {
  const given = { price: { ...price } };
  for (const input of [{}, given]) {
    const first = checkInput("ticket.pay", input);
    assert.ok(first.ok);
    (first.values.price as { amount: string }).amount = "9.00";
    assert.deepEqual(checkInput("ticket.pay", input), passes({ price }));
  }
  assert.deepEqual(catalog.find(({ name }) => name === "ticket.pay")?.input.price?.settings.default, price);
});

test("S-022.4 no answer holds a refused value, however deep it is", () => {
  const deep = JSON.parse(`${"[".repeat(200_000)}${"]".repeat(200_000)}`);
  const secret = "hunter2";
  for (const value of [
    deep,
    secret,
    { amount: secret, currency: secret, [secret]: 1 },
    { amount: deep, currency: "EUR" },
  ]) {
    for (const [action, input] of [
      ["ticket.reply", { ...full, ticket: value, internal: value, other: value }],
      ["ticket.pay", { price: value, rate: value }],
      ["ticket.close", { id: value, version: value }],
      ["ticket.create", { ...created, priority: value }],
    ] as const) {
      const answer = checkInput(action, input);
      assert.ok(!answer.ok);
      assert.ok(!JSON.stringify(answer).includes(secret));
    }
  }
});
