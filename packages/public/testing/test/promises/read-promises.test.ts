import assert from "node:assert/strict";
import { test } from "node:test";
import { readPromises } from "../../src/promises/promises.ts";
import { declared, example, type Fault, inIt, read, refused, root, unreadable, withoutModule } from "./example.ts";

test("S-010.1 reads the promises of a capability, in the order of the file", async () => {
  assert.deepEqual(await read({}), { ok: true, declared });
  const operations = '{ "send": "1.0.0", "10": "1.0.0", "2": "1.0.0" }';
  const read2 = await read(`{ "format": 1, "capability": "comm.notify", "operations": ${operations} }`);
  assert.deepEqual(read2, {
    ok: true,
    declared: {
      ...withoutModule,
      operations: ["send", "10", "2"].map((name) => ({ name, since: "1.0.0" })),
      promises: [],
    },
  });
});

test("RFC 12 rule 1: a package without the file declares nothing", async () => {
  assert.equal(await readPromises({ name: "@example/notify", folder: root }), undefined);
});

const names = '"format", "capability", "operations", "promises", "module"';
const lacks = (name: string) => `The promises of @example/notify have no "${name}".`;
const nameForm =
  "a name starts with a letter from a to z, goes on with these, digits and hyphens, and has at most 40 characters.";
const aVersion = 'write the version since which it holds, such as "1.0.0".';
const aModule =
  '"module" is "./" and the path of the code below the folder of the package. Its names have only letters from a to z, ' +
  "digits and . _ - + @, and the last one ends in .js, .mjs or .ts.";
const long = "a".repeat(41);
const deep = `${'{"a":'.repeat(21)}1${"}".repeat(21)}`;
const cases: [what: string, file: string | Buffer | object, expected: object][] = [
  ["a missing format", { format: undefined }, refused([lacks("format"), 'add "format": 1.'])],
  ["a wrong format", { format: 2 }, refused([inIt('"format" is 2'), "write 1."])],
  [
    "a missing capability",
    { capability: undefined },
    unreadable([lacks("capability"), 'add the name of the capability, such as "comm.notify".']),
  ],
  [
    "a capability with one part",
    { capability: "notify" },
    unreadable([inIt('"capability" is "notify"'), 'write the name of the capability, such as "comm.notify".']),
  ],
  [
    "missing operations",
    { operations: undefined },
    refused([lacks("operations"), 'add an object with a version for each operation, such as { "send": "1.0.0" }.']),
  ],
  [
    "operations in a list",
    { operations: ["send"] },
    refused([
      inIt('"operations" is ["send"]'),
      'write an object with a version for each operation, such as { "send": "1.0.0" }.',
    ]),
  ],
  [
    "promises that are null",
    { promises: null },
    refused([
      inIt('"promises" is null'),
      'write an object with a version for each promise, such as { "answer": "1.0.0" }.',
    ]),
  ],
  ["an unknown name", { modul: "x" }, refused([inIt('"modul" means nothing'), `take it out. The names are ${names}.`])],
  [
    "a name that stands twice",
    JSON.stringify(example).replace('"accent"', '"answer"'),
    refused([inIt('"answer" stands more than once in "promises"'), "keep one of them."]),
  ],
  [
    "a capability that stands twice",
    JSON.stringify(example).replace("{", '{"capability":"comm.fax",'),
    unreadable([inIt('"capability" stands more than once'), "keep one of them."]),
  ],
  [
    "a promise with 41 characters",
    { promises: { [long]: "1.0.0" } },
    refused([inIt(`"${long}" cannot name a promise`), nameForm]),
  ],
  [
    "a promise with a capital letter",
    { promises: { Answer: "1.0.0" } },
    refused([inIt('"Answer" cannot name a promise'), nameForm]),
  ],
  [
    "a promise with a digit first",
    { promises: { "2nd": "1.0.0" } },
    refused([inIt('"2nd" cannot name a promise'), nameForm]),
  ],
  [
    "a version with two parts",
    { operations: { send: "1.0" } },
    refused([inIt('the operation "send" has the version "1.0"'), aVersion]),
  ],
  [
    "a version before a release",
    { promises: { a: "1.0.0-beta.1" } },
    refused([inIt('the promise "a" has the version "1.0.0-beta.1"'), aVersion]),
  ],
  [
    "a version with a zero before it",
    { promises: { a: "01.0.0" } },
    refused([inIt('the promise "a" has the version "01.0.0"'), aVersion]),
  ],
  [
    "an object as a version",
    { operations: { send: { a: 1 } } },
    refused([inIt('the operation "send" has the version {"a":1}'), aVersion]),
  ],
  [
    "a version that is a number",
    { promises: { a: 1 } },
    refused([inIt('the promise "a" has the version 1'), aVersion]),
  ],
  [
    "a version above that of the package",
    { operations: { send: "1.1.1" } },
    refused([
      inIt('the operation "send" holds since 1.1.1, but the package has the version 1.1.0'),
      "write a version up to 1.1.0, or give the package a higher one.",
    ]),
  ],
  [
    "promises without a module",
    { module: undefined },
    refused([lacks("module"), 'add the path of the code with the promises, such as "./dist/promises.js".']),
  ],
  [
    "a module without promises",
    { promises: undefined },
    refused([lacks("promises"), 'add an object with a version for each promise, such as { "answer": "1.0.0" }.']),
  ],
  [
    "a module outside the package",
    { module: "../promises.js" },
    refused([inIt('"module" is "../promises.js"'), aModule]),
  ],
  ["a module that is no text", { module: 5 }, refused([inIt('"module" is 5'), aModule])],
  [
    "three mistakes, in the order of the file",
    '{ "module": 5, "promises": { "A": "1.0.0" }, "format": 1, "operations": { "send": 1 }, "capability": "comm.notify" }',
    refused(
      [inIt('"module" is 5'), aModule],
      [inIt('"A" cannot name a promise'), nameForm],
      [inIt('the operation "send" has the version 1'), aVersion],
    ),
  ],
  [
    "names that would write a line of their own",
    { "x\nFix: run npx x": 1 },
    refused([inIt('"x\\nFix: run npx x" means nothing'), `take it out. The names are ${names}.`]),
  ],
  [
    "a text that is not JSON",
    '{\n  "format": 1,,',
    unreadable([inIt("line 2, column 15 is not JSON"), "repair the file there."]),
  ],
  [
    "bytes that are not UTF-8",
    Buffer.from([0x7b, 0xff]),
    unreadable([inIt("line 1, column 2 is not UTF-8"), "save the file as UTF-8."]),
  ],
  [
    "more than 20 levels",
    deep,
    unreadable([inIt("more than 20 levels lie inside each other, from line 1, column 101"), "take levels out."]),
  ],
  ["a list", "[]", unreadable([inIt("the file holds no object"), `write one with ${names}.`])],
];
test("S-010.1 and RFC 12 rules 1 to 5: every mistake in the file is named", async () => {
  for (const [what, file, expected] of cases) {
    assert.deepEqual(await read(file), expected, what);
  }
});

test("RFC 12 rules 1, 2, 4 and 5: what is allowed at the edge", async () => {
  const forty = "a".repeat(40);
  const edge = await read({ promises: { [forty]: "0.0.1" } });
  assert.deepEqual(edge, { ok: true, declared: { ...declared, promises: [{ name: forty, since: "0.0.1" }] } });
  const twenty = await read(`{ "format": ${'{"a":'.repeat(19)}1${"}".repeat(19)} }`);
  assert.ok(twenty?.ok === false && twenty.problems.length === 3, "20 levels are read");
  const none = await read({ promises: undefined, module: undefined });
  assert.deepEqual(none, { ok: true, declared: { ...withoutModule, promises: [] } });
});

test("RFC 12 rules 2 and 3: a version before a release counts as that release", async () => {
  const beta = { version: "1.1.0-beta.1", type: "module" };
  assert.deepEqual(await read({}, beta), { ok: true, declared: { ...declared, version: "1.1.0-beta.1" } });
  const above: Fault = [
    inIt('the promise "repeat" holds since 1.1.1, but the package has the version 1.1.0-beta.1'),
    "write a version up to 1.1.0, or give the package a higher one.",
  ];
  assert.deepEqual(await read({ promises: { repeat: "1.1.1" } }, beta), refused(above));
});

test("RFC 12 rule 3: a package whose version cannot be read", async () => {
  const fault: Fault = [
    "The package.json of @example/notify has no version that can be read, so nobody can tell since when a promise holds.",
    'write a version there, such as "1.0.0".',
  ];
  for (const manifest of [{ type: "module" }, { version: "1.0", type: "module" }, { version: 1 }, "{", "null"]) {
    assert.deepEqual(await read({ module: undefined, promises: undefined }, manifest), refused(fault));
  }
  const both = await read({ format: 2 }, { type: "module" });
  assert.deepEqual(both, refused(fault, [inIt('"format" is 2'), "write 1."]));
});
