// The file that says what other programs rely on (RFC 37 rule 35).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Contract, contractText, readContract } from "../../src/api/api.ts";
import { accepted, close, hidden, messages, survey, ticket } from "../support/contracts-example.ts";

const bytesOf = (text: string) => new TextEncoder().encode(text);

test("RFC 37 rule 35: the same app gives the same bytes in whatever order it was read, and they are read again", () => {
  const turned: Contract = {
    form: 1,
    actions: accepted.actions.toReversed(),
    collections: accepted.collections.toReversed(),
    offers: { mcp: ["ticket.close"], rest: ["csat.survey.send", "ticket.read", "ticket.close"] },
  };
  const text = contractText(accepted);
  assert.equal(contractText(turned), text);
  assert.match(text, /^\{\n {2}"actions": \[/);
  const read = readContract(bytesOf(text));
  assert.ok(read.ok, JSON.stringify(read));
  assert.equal(contractText(read.contract), text);
  assert.deepEqual([messages(read.contract), messages(accepted, read.contract)], [[], []]);
});

test("RFC 37 rule 35: a file that is broken, not whole or of another form is refused, and nothing of it is shown", () => {
  const secret = "s3cret";
  const text = (change: object) => JSON.stringify({ ...accepted, ...change });
  const twice = { actions: [close, close, hidden, survey] };
  const cases: [text: string, message: RegExp][] = [
    ["", /cannot be read as JSON/],
    [`{\n<<<<<<< ${secret}\n}`, /cannot be read as JSON: see line 2, column 1\./],
    [`{ "form": 1, "form": 1, "${secret}": 1 }`, /twice in the same object/],
    ["[]", /"form": 1/],
    [text({ form: 2 }), /"form": 1/],
    [text({ actions: undefined }), /"actions" is missing/],
    [text({ actions: [{ ...close, takesVersion: secret }] }), /"actions" is missing, or/],
    [
      text({ actions: [{ ...close, input: { reason: { ...close.input["reason"], settings: { max: secret } } } }] }),
      /"actions"/,
    ],
    [text({ collections: [{ ...ticket, plural: 1 }] }), /"collections"/],
    [text({ offers: { rest: secret } }), /"offers" is missing, or/],
    [text(twice), /stands in it twice/],
    [text({ offers: { rest: [secret] } }), /does not describe/],
  ];
  for (const [file, message] of cases) {
    const read = readContract(bytesOf(file));
    assert.ok(!read.ok, file);
    assert.match(read.message, message);
    assert.ok(!read.message.includes(secret));
  }
});

test("RFC 37 rule 35: an empty file, another kind of JSON and 100,000 levels are refused, and nothing throws", () => {
  const deep = `{ "form": 1, "actions": ${"[".repeat(100_000)}${"]".repeat(100_000)} }`;
  for (const file of ["", " ", "null", "[]", "1", '{ "form": "1" }', deep]) {
    assert.equal(readContract(bytesOf(file)).ok, false, file.slice(0, 40));
  }
  assert.equal(readContract(new Uint8Array([0xff, 0xfe])).ok, false);
});

test("RFC 37 rule 35: names that every object has are compared like others, and a line break is shown in its safe form", () => {
  for (const name of ["__proto__", "constructor", "a\nb"]) {
    const input = JSON.parse(JSON.stringify(accepted.actions[0]?.input).replace('"reason"', JSON.stringify(name)));
    const action = { ...accepted.actions[0], input } as Contract["actions"][number];
    const text = contractText({ ...accepted, actions: [action, ...accepted.actions.slice(1)] });
    const read = readContract(bytesOf(text));
    assert.ok(read.ok, JSON.stringify(read));
    assert.deepEqual(messages(read.contract, read.contract), []);
    assert.deepEqual(messages(accepted, read.contract), [
      `"ticket.close" no longer has the input ${JSON.stringify(name)}.`,
    ]);
  }
  for (const name of ["__proto__", "constructor", "a\\nb"]) {
    const collections = [{ ...ticket, name }, ...accepted.collections];
    const older = { ...accepted, collections, offers: { [name]: [`${name}.read`] } };
    const read = readContract(bytesOf(contractText(older)));
    assert.ok(read.ok, JSON.stringify(read));
    assert.deepEqual(messages(accepted, read.contract), [
      `${name === "a\nb" ? '"a\\nb"' : name} no longer offers ${JSON.stringify(`${name}.read`)}.`,
    ]);
  }
});
