import assert from "node:assert/strict";
import { test } from "node:test";
import type { LoadProblem } from "@unpublished/contracts";
import { failed, read, repeated, wrong } from "../support/config-problems.ts";

const withMayWrite = (text: string) => read(`{"app": "a", "plugins": [], "mayWrite": ${text}}`);
const noPackage = (name: string) =>
  wrong(
    `mayWrite[${name}]`,
    `${name} cannot be the name of a package.`,
    'write the name under which the package is installed, such as "mail-a". Paths, addresses and modules of Node.js are none.',
  );
const noObject = (is: string) =>
  wrong(
    "mayWrite",
    `An object with the collections that each plugin may write belongs here. This is ${is}.`,
    'write an object, such as { "mail-a": ["ticket"] }.',
  );
const noList = (is: string) =>
  wrong(
    'mayWrite["b"]',
    `A list of the names of collections belongs here. This is ${is}.`,
    'write a list, such as ["ticket"].',
  );
const noText = (index: number, is: string) =>
  wrong(
    `mayWrite["b"][${index}]`,
    `The name of a collection belongs here. This is ${is}.`,
    'write the name of a collection that this plugin may write, such as "ticket".',
  );
const twice = (index: number) =>
  wrong(`mayWrite["b"][${index}]`, "The same name stands in this list already.", "take it out.");

test("S-022.3 the configuration says what each plugin may write, also one that is not enabled", () => {
  const mayWrite = { "@example/csat": ["ticket", "csat2.survey"], b: ["ticket"], c: [] };
  assert.deepEqual(withMayWrite(JSON.stringify(mayWrite)), { ok: true, config: { app: "a", plugins: [], mayWrite } });
});

test("RFC 14 rule 55: each wrong form of mayWrite is named with its place", () => {
  const cases: [text: string, ...problems: LoadProblem[]][] = [
    ["null", noObject("null")],
    ['["ticket"]', noObject("a list")],
    ['{"b": "ticket"}', noList("a text")],
    ['{"b": {"ticket": true}}', noList("an object")],
    ['{"b": ["ticket", 5, ["x"], null]}', noText(1, "a number"), noText(2, "a list"), noText(3, "null")],
    ['{"b": ["ticket", "message", "ticket", "ticket"]}', twice(2), twice(3)],
    ['{"b": [5, 5]}', noText(0, "a number"), twice(1)],
    ['{"b": ["ticket"], "b": 5}', repeated('mayWrite["b"]', '"b"')],
    ...["Mail", "../x", "fs", "", "__proto__", "constructor", "prototype"].map((name): [string, LoadProblem] => [
      `{"${name}": ["ticket"]}`,
      noPackage(`"${name}"`),
    ]),
    ['{"__proto__": 5, "b": 1}', noPackage('"__proto__"'), noList("a number")],
  ];
  for (const [text, ...problems] of cases) {
    assert.deepEqual(withMayWrite(text), failed(...problems), text);
  }
});
