import assert from "node:assert/strict";
import { test } from "node:test";
import type { LoadProblem } from "@unpublished/contracts";
import { failed, read, repeated, wrong } from "../support/config-problems.ts";

const withMayUse = (text: string) => read(`{"app": "a", "plugins": [], "mayUse": ${text}}`);
const noPackage = (name: string) =>
  wrong(
    `mayUse[${name}]`,
    `${name} cannot be the name of a package.`,
    'write the name under which the package is installed, such as "mail-a". Paths, addresses and modules of Node.js are none.',
  );
const noObject = (is: string) =>
  wrong(
    "mayUse",
    `An object with the rights to what belongs to others that each plugin may use belongs here. This is ${is}.`,
    'write an object, such as { "mail-a": ["ticket.read"] }.',
  );
const noList = (is: string) =>
  wrong(
    'mayUse["b"]',
    `A list of the names of rights belongs here. This is ${is}.`,
    'write a list, such as ["ticket.read"].',
  );
const noText = (index: number, is: string) =>
  wrong(
    `mayUse["b"][${index}]`,
    `The name of a right belongs here. This is ${is}.`,
    'write the name of a right that this plugin may use, such as "ticket.read".',
  );
const twice = (index: number) =>
  wrong(`mayUse["b"][${index}]`, "The same name stands in this list already.", "take it out.");

test("RFC 22 rule 19: the configuration says what each plugin may use, also one that is not enabled", () => {
  const mayUse = { "@example/csat": ["ticket.read", "csat2.survey.send"], b: ["ticket.read"], c: [] };
  assert.deepEqual(withMayUse(JSON.stringify(mayUse)), { ok: true, config: { app: "a", plugins: [], mayUse } });
});

test("RFC 22 rule 19: each wrong form of mayUse is named with its place", () => {
  const cases: [text: string, ...problems: LoadProblem[]][] = [
    ["null", noObject("null")],
    ['["ticket"]', noObject("a list")],
    ['{"b": "ticket"}', noList("a text")],
    ['{"b": {"ticket": true}}', noList("an object")],
    ['{"b": ["ticket", 5, ["x"], null]}', noText(1, "a number"), noText(2, "a list"), noText(3, "null")],
    ['{"b": ["ticket", "message", "ticket", "ticket"]}', twice(2), twice(3)],
    ['{"b": [5, 5]}', noText(0, "a number"), twice(1)],
    ['{"b": ["ticket"], "b": 5}', repeated('mayUse["b"]', '"b"')],
    ...["Mail", "../x", "fs", "", "__proto__", "constructor", "prototype"].map((name): [string, LoadProblem] => [
      `{"${name}": ["ticket"]}`,
      noPackage(`"${name}"`),
    ]),
    ['{"__proto__": 5, "b": 1}', noPackage('"__proto__"'), noList("a number")],
  ];
  for (const [text, ...problems] of cases) {
    assert.deepEqual(withMayUse(text), failed(...problems), text);
  }
});
