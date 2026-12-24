// (S) No password of a setup and no secret of the settings stands in a report (RFC 33 rule 47, S-053.1).
import assert from "node:assert/strict";
import { test } from "node:test";
import { showTestReport } from "@unpublished/testing";
import { makeTestReport, type RunFacts } from "../../src/run-report/run-report.ts";

/** A secret, wherever one can come from outside. */
const factsWith = (secret: string, secrets = [secret]): RunFacts => {
  const around = `before ${secret} after`;
  return {
    ...{ test: "conformance", tried: { collections: 1, relations: 1, actions: 1, requests: 1 }, secrets },
    setups: [{ name: "postgres", version: "16.15", tried: false, counts: true, why: around }],
    untested: [{ owner: around, name: around, why: around }],
    found: [
      {
        ...{ code: "conformance.different", says: `overdue says: ${around}`, file: around, test: around, call: 1 },
        ...{ owner: around, name: around, where: [around], fix: around },
        sent: { password: secret, [secret]: [around, JSON.stringify({ [secret]: secret })] },
        answers: [{ name: "postgres", version: "16.15", answer: { text: around, whole: secret } }],
      },
      {
        problem: {
          ...{ code: "schema.invalid_json", message: around, fix: around },
          where: [{ plugin: around, file: around, place: around }],
        },
      },
    ],
  };
};
const reportOf = (facts: RunFacts) => {
  const report = makeTestReport(facts);
  return { report, all: `${showTestReport(report)}\n${JSON.stringify(report)}` };
};

const secrets: Readonly<Record<string, string>> = {
  plain: "Xk4Qp9",
  "a quotation mark": 'Xk4"Qp9',
  "a quotation mark and an accent": 'Xk4"\u00e9Qp9',
  "a backslash": "Xk4\\Qp9",
  "a line break": "Xk4\nQp9",
  "a control character": "Xk4\u0007Qp9",
  "an accent": "Xk4\u00e9Qp9",
  "an accent as two signs": "Xk4e\u0301Qp9",
  "300 characters": `Xk4${"0123456789".repeat(29)}Qp9wwww`,
  "300 characters with quotation marks": `Xk4${'"\\'.repeat(145)}Qp9wwww`,
  "the sign itself": "secret",
  "a word of a code": "schema",
};
for (const [what, secret] of Object.entries(secrets)) {
  test(`(S) S-053.1: a secret with ${what} stands nowhere, in no form`, () => {
    const { report, all } = reportOf(factsWith(secret));
    // A code is a word of the framework, whatever a secret is.
    const rest = all.replaceAll("[secret]", "").replaceAll("schema.invalid_json", "");
    for (const part of [secret, "Xk4", "Qp9", "01234567", "secret"]) {
      assert.equal(rest.includes(part), false, `${part} in ${all}`);
    }
    // What stands around it is still there.
    assert.equal(all.includes("before [secret] after"), true);
    assert.match(report.problems.at(-1)?.message ?? "", /Sent: \{ "password": "\[secret\]", "\[secret\]": \[/);
  });
}

const found = (more: object): RunFacts["found"] => [
  { ...{ code: "conformance.different", says: "x", where: [], fix: "x" }, ...more },
];
const messageOf = (secretsOfRun: readonly string[], more: object) =>
  makeTestReport({ ...factsWith("x"), secrets: secretsOfRun, untested: [], found: found(more) }).problems[0]?.message;

test("(S) S-053.1: a secret that was changed or cut before it came here is found too", () => {
  const secret = 'Xk4"\u00e9 0123456789Qp9';
  const nfc = "Xk4e\u0301 0123456789Qp9";
  assert.equal(messageOf([secret], { says: `at ${encodeURIComponent(secret)}/x` }), "at [secret]/x");
  assert.equal(messageOf([secret], { says: `at ${secret.slice(0, 14)}...` }), "at [secret]...");
  assert.equal(messageOf([nfc], { says: `at ${nfc.normalize("NFC")}.` }), "at [secret].");
});

test("(S) S-053.1: in an address, a secret is found with small hexadecimal digits, and with + for a space", () => {
  const secret = "Xk4\u00e9 / Qp9!";
  for (const form of [
    ...["Xk4%c3%a9%20%2f%20Qp9!", "Xk4%C3%a9%20%2F%20Qp9!", "Xk4%C3%A9+%2F+Qp9!", "Xk4%c3%a9+%2f+Qp9%21"],
    ...["Xk4%C3%A9+%2F+Qp9%21"],
  ]) {
    assert.equal(messageOf([secret], { says: `at ${form}/x` }), "at [secret]/x", form);
  }
  // One that itself ends in the middle of such a sign.
  assert.equal(messageOf(["Xk4%c"], { says: "at Xk4%c3" }), "at [secret]3");
});

test("(S) S-053.1: of secrets that lie in each other or overlap, no part is left", () => {
  assert.equal(messageOf(["abcdef", "cd"], { says: "1 abcdef 2" }), "1 [secret] 2");
  assert.equal(messageOf(["cde", "abcdef"], { says: "1 abcdef 2 cde" }), "1 [secret] 2 [secret]");
  assert.equal(messageOf(["abcdef", "defghi"], { says: "1 abcdefghi 2" }), "1 [secret] 2");
  assert.equal(messageOf(["defghi", "abcdef"], { says: "1 abcdefabcdef 2" }), "1 [secret][secret] 2");
});

test("S-053.1: a secret of one or two characters is hidden where it is a whole value, and the report stays readable", () => {
  assert.equal(
    messageOf(["a", "12", ""], { says: "a rental in 12 days", sent: { a: "a", b: "a b", n: 12, m: 120 } }),
    'a rental in 12 days\nSent: { "a": "[secret]", "b": "a b", "n": "[secret]", "m": 120 }',
  );
  assert.equal(messageOf(["1234"], { says: "x", sent: [1234, 51_234_5] }), 'x\nSent: ["[secret]", 5[secret]5]');
});
