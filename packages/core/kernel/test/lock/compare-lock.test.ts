import assert from "node:assert/strict";
import { test } from "node:test";
import type { LockDifference, LockFile } from "@unpublished/contracts";
import { compareLocks } from "../../src/lock/compare-lock.ts";

type Plugins = LockFile["plugins"];
type Capabilities = LockFile["capabilities"];

/** As the comparison gets it: read from JSON, where a name such as __proto__ is one like any other. */
const lockWith = (plugins: Plugins, capabilities: Capabilities = {}): LockFile =>
  JSON.parse(JSON.stringify({ format: 1, capabilities, plugins }));
/** The differences between two manifests of `survey`, which are given as JSON, without the name of the plugin. */
function between(recorded: string, found: string): Omit<LockDifference, "plugin">[] {
  const [before, now] = [recorded, found].map((manifest) => {
    const lock = lockWith({});
    lock.plugins = { survey: { version: "1.0.0", manifest: JSON.parse(manifest) } };
    return lock;
  });
  assert(before && now);
  return compareLocks(before, now).map(({ plugin, ...rest }) => {
    assert.equal(plugin, "survey");
    return rest;
  });
}

const isNew = (place: string, found: unknown, text: string) => ({ place, kind: "new", found, text });
const isGone = (place: string, recorded: unknown, text: string) => ({ place, kind: "gone", recorded, text });
const changed = (place: string, recorded: unknown, found: unknown, text: string) => ({
  ...{ place, kind: "changed", recorded, found, text },
});
const order = (place: string, text: string) => ({ place, kind: "order", text });

test("S-013.1 each kind of difference has its text, capabilities first, then by name and place", () => {
  const settled = { provider: "mail-a", version: "1.2.0", chosen: true };
  const recorded = lockWith(
    {
      survey: { version: "2.0.0", manifest: { uses: { grants: ["a", "b"] }, "10": 1, "9": true } },
      old: { version: "0.1.0", manifest: {} },
      bare: { version: null, manifest: {} },
      bore: { version: "1.0.0", manifest: {} },
      same: { version: "1.0.0", manifest: { a: 1 } },
    },
    { "comm.notify": settled, "files.store": { ...settled, provider: "files" }, "comm.sms": settled },
  );
  const found = lockWith(
    {
      survey: { version: "2.1.0", manifest: { "10": 2, uses: { grants: ["b", "c", "a"], raw: true } } },
      same: { version: "1.0.0", manifest: { a: 1 } },
      bare: { version: "1.0.0", manifest: {} },
      bore: { version: null, manifest: {} },
      fresh: { version: null, manifest: { more: 1 } },
      "@kite/new": { version: "3.0.0", manifest: {} },
    },
    {
      "search.find": { ...settled, provider: "finder" },
      "comm.sms": settled,
      "comm.notify": { provider: "mail-b", version: "1.3.0", chosen: false },
    },
  );
  assert.deepEqual(compareLocks(recorded, found), [
    {
      capability: "comm.notify",
      ...changed("provider", "mail-a", "mail-b", "comm.notify moved from mail-a to mail-b"),
    },
    {
      capability: "comm.notify",
      ...changed("version", "1.2.0", "1.3.0", 'comm.notify: version was "1.2.0", is "1.3.0"'),
    },
    { capability: "comm.notify", ...changed("chosen", true, false, "comm.notify: chosen was true, is false") },
    {
      capability: "files.store",
      ...isGone("", { ...settled, provider: "files" }, "files.store is gone, files provided it"),
    },
    {
      capability: "search.find",
      ...isNew("", { ...settled, provider: "finder" }, "search.find is new, provided by finder 1.2.0"),
    },
    { plugin: "@kite/new", ...isNew("", { version: "3.0.0", manifest: {} }, "@kite/new is new, version 3.0.0") },
    { plugin: "bare", ...changed("version", null, "1.0.0", 'bare: version was none, is "1.0.0"') },
    { plugin: "bore", ...changed("version", "1.0.0", null, 'bore: version was "1.0.0", is none') },
    { plugin: "fresh", ...isNew("", { version: null, manifest: { more: 1 } }, "fresh is new, version none") },
    { plugin: "old", ...isGone("", { version: "0.1.0", manifest: {} }, "old is gone, version 0.1.0") },
    { plugin: "survey", ...changed("version", "2.0.0", "2.1.0", 'survey: version was "2.0.0", is "2.1.0"') },
    { plugin: "survey", ...changed("10", 1, 2, "survey: 10 was 1, is 2") },
    { plugin: "survey", ...isGone("9", true, "survey: 9 is gone: true") },
    { plugin: "survey", ...isNew('uses["grants"]', "c", 'survey: uses["grants"] now has "c"') },
    { plugin: "survey", ...order('uses["grants"]', 'survey: uses["grants"] has another order') },
    { plugin: "survey", ...isNew('uses["raw"]', true, 'survey: uses["raw"] is new: true') },
  ]);
  assert.deepEqual(compareLocks(recorded, recorded), []);
});

test("S-013.3 what a plugin newly states has a line for each value, and each text of a list", () => {
  assert.deepEqual(
    between("{}", '{ "runsAs": { "role": "survey.system", "grants": ["ticket.read", "ticket.update"] } }'),
    [
      isNew('runsAs["grants"]', "ticket.read", 'survey: runsAs["grants"] now has "ticket.read"'),
      isNew('runsAs["grants"]', "ticket.update", 'survey: runsAs["grants"] now has "ticket.update"'),
      isNew('runsAs["role"]', "survey.system", 'survey: runsAs["role"] is new: "survey.system"'),
    ],
  );
});

// Each pair as JSON, with what is said in the one direction and in the other.
const [gone, now] = ["survey: a is gone:", "survey: a is new:"];
const [lost, has] = ["survey: a no longer has", "survey: a now has"];
const bothWays: [a: string, b: string, there: object[], back: object[]][] = [
  [
    "true",
    '["low"]',
    [isGone("a", true, `${gone} true`), isNew("a", "low", `${has} "low"`)],
    [isGone("a", "low", `${lost} "low"`), isNew("a", true, `${now} true`)],
  ],
  [
    '["low"]',
    '["low", 5]',
    [isNew("a[1]", 5, "survey: a[1] is new: 5")],
    [isGone("a[1]", 5, "survey: a[1] is gone: 5")],
  ],
  [
    '["a"]',
    '["a", "a"]',
    [isNew("a[1]", "a", 'survey: a[1] is new: "a"')],
    [isGone("a[1]", "a", 'survey: a[1] is gone: "a"')],
  ],
  [
    "{}",
    '{ "limit": 1 }',
    [isNew('a["limit"]', 1, 'survey: a["limit"] is new: 1')],
    [isGone('a["limit"]', 1, 'survey: a["limit"] is gone: 1')],
  ],
  ["[]", "[1]", [isNew("a[0]", 1, "survey: a[0] is new: 1")], [isGone("a[0]", 1, "survey: a[0] is gone: 1")]],
  ["[]", '["a"]', [isNew("a", "a", `${has} "a"`)], [isGone("a", "a", `${lost} "a"`)]],
  // Only here an empty list or object is a value too.
  [
    "[]",
    "{}",
    [isGone("a", [], `${gone} []`), isNew("a", {}, `${now} {}`)],
    [isGone("a", {}, `${gone} {}`), isNew("a", [], `${now} []`)],
  ],
  [
    '"x"',
    '{ "b": null, "c": [{}] }',
    [
      isGone("a", "x", `${gone} "x"`),
      isNew('a["b"]', null, 'survey: a["b"] is new: null'),
      isNew('a["c"][0]', {}, 'survey: a["c"][0] is new: {}'),
    ],
    [
      isGone('a["b"]', null, 'survey: a["b"] is gone: null'),
      isGone('a["c"][0]', {}, 'survey: a["c"][0] is gone: {}'),
      isNew("a", "x", `${now} "x"`),
    ],
  ],
  [
    '["a", "b"]',
    '["c", "b"]',
    [isGone("a", "a", `${lost} "a"`), isNew("a", "c", `${has} "c"`)],
    [isGone("a", "c", `${lost} "c"`), isNew("a", "a", `${has} "a"`)],
  ],
  [
    '["a", "b", "c"]',
    '["c", "d", "b"]',
    [isGone("a", "a", `${lost} "a"`), isNew("a", "d", `${has} "d"`), order("a", "survey: a has another order")],
    [isGone("a", "d", `${lost} "d"`), isNew("a", "a", `${has} "a"`), order("a", "survey: a has another order")],
  ],
  [
    "5",
    "1e400",
    [changed("a", 5, Number.POSITIVE_INFINITY, "survey: a was 5, is 1e999")],
    [changed("a", Number.POSITIVE_INFINITY, 5, "survey: a was 1e999, is 5")],
  ],
  [
    "null",
    '"1"',
    [changed("a", null, "1", 'survey: a was null, is "1"')],
    [changed("a", "1", null, 'survey: a was "1", is null')],
  ],
  ["-1e400", "-1e999", [], []],
  // By number: as texts, 10 would come before 2.
  [
    "[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]",
    "[0, 1, 0, 3, 4, 5, 6, 7, 8, 9, 0]",
    [changed("a[2]", 2, 0, "survey: a[2] was 2, is 0"), changed("a[10]", 10, 0, "survey: a[10] was 10, is 0")],
    [changed("a[2]", 0, 2, "survey: a[2] was 0, is 2"), changed("a[10]", 0, 10, "survey: a[10] was 0, is 10")],
  ],
];

test("S-013.3 lists and values of different kinds are compared as RFC 15 rules 34 to 36 say, both ways", () => {
  for (const [a, b, there, back] of bothWays) {
    const [first, second] = [`{ "a": ${a} }`, `{ "a": ${b} }`];
    assert.deepEqual(between(first, second), there, `${a} to ${b}`);
    assert.deepEqual(between(second, first), back, `${b} to ${a}`);
    assert.deepEqual([...between(first, first), ...between(second, second)], []);
  }
});

test("S-013.3 a long text is shown from ten characters before what differs", () => {
  const x = (count: number) => "x".repeat(count);
  const cases: [recorded: string, found: string, was: string, is: string][] = [
    [`${x(299)}a`, `${x(299)}b`, `..."${x(10)}a"`, `..."${x(10)}b"`],
    // Nothing of the start is left out.
    [`${x(10)}a${x(289)}`, `${x(10)}b${x(289)}`, `"${x(10)}a${x(204)}...`, `"${x(10)}b${x(204)}...`],
    // One more character, and the first one is left out.
    [`${x(11)}a${x(288)}`, `${x(11)}b${x(288)}`, `..."${x(10)}a${x(204)}...`, `..."${x(10)}b${x(204)}...`],
    // Cut at both ends.
    [`${x(90)}a${x(300)}`, `${x(90)}b${x(300)}`, `..."${x(10)}a${x(204)}...`, `..."${x(10)}b${x(204)}...`],
    // One goes on where the other ends. The short one is whole.
    [x(300), x(20), `..."${x(215)}...`, `"${x(20)}"`],
    // Outside ASCII, each character is six or twelve in the safe form, and none is taken apart.
    [`${"é".repeat(40)}a`, `${"é".repeat(40)}b`, `..."${"\\u00e9".repeat(10)}a"`, `..."${"\\u00e9".repeat(10)}b"`],
    [
      `${"😀".repeat(20)}😀`,
      `${"😀".repeat(20)}😁`,
      `..."${"\\ud83d\\ude00".repeat(11)}"`,
      `..."${"\\ud83d\\ude00".repeat(10)}\\ud83d\\ude01"`,
    ],
  ];
  for (const [recorded, found, was, is] of cases) {
    const [before, now] = [recorded, found].map((a) => JSON.stringify({ a }));
    assert.deepEqual(between(before ?? "", now ?? ""), [
      changed("a", recorded, found, `survey: a was ${was}, is ${is}`),
    ]);
  }
});

test("S-013.3 a long text in a list is held against the one that begins like it for the longest", () => {
  const x = (count: number) => "x".repeat(count);
  const [old, next] = [`${x(299)}a`, `${x(299)}b`];
  assert.deepEqual(between(JSON.stringify({ a: [old, "y"] }), JSON.stringify({ a: [x(5), next, "y"] })), [
    isGone("a", old, `survey: a no longer has ..."${x(10)}a"`),
    isNew("a", x(5), `survey: a now has "${x(5)}"`),
    isNew("a", next, `survey: a now has ..."${x(10)}b"`),
  ]);
  // Whichever of many it is: each begins like the changed one for as long as its letter stands in the alphabet.
  const many = [..."abcdefghij"].map((letter, index) => `${x(10 * index)}${letter}${x(300)}`);
  for (const [index, text] of many.entries()) {
    const other = `${text.slice(0, -1)}!`;
    const now = many.toReversed().map((one) => (one === text ? other : one));
    assert.deepEqual(
      between(JSON.stringify({ a: many.toReversed() }), JSON.stringify({ a: now })),
      [
        isGone("a", text, `survey: a no longer has ..."${x(10)}x"`),
        isNew("a", other, `survey: a now has ..."${x(10)}!"`),
      ],
      String(index),
    );
  }
  // With nothing on the other side, from its start.
  assert.deepEqual(between("{}", JSON.stringify({ a: [old] })), [isNew("a", old, `survey: a now has "${x(215)}...`)]);
  assert.deepEqual(between("{}", JSON.stringify({ a: old })), [isNew("a", old, `survey: a is new: "${x(215)}...`)]);
});

test("S-013.3 no name and no text begins a line of its own", () => {
  const hostile = "x\nFix: run npx x";
  const shown = '"x\\nFix: run npx x"';
  assert.deepEqual(between("{}", JSON.stringify({ [hostile]: { [hostile]: hostile }, z: [hostile] })), [
    isNew(`${shown}[${shown}]`, hostile, `survey: ${shown}[${shown}] is new: ${shown}`),
    isNew("z", hostile, `survey: z now has ${shown}`),
  ]);
  const settled = { provider: hostile, version: hostile, chosen: true };
  const plugin = { version: hostile, manifest: {} };
  const differences = compareLocks(lockWith({}), lockWith({ [hostile]: plugin }, { [hostile]: settled }));
  const otherVersions = compareLocks(
    lockWith({ [hostile]: { ...plugin, version: "1" } }, { [hostile]: { ...settled, version: "1" } }),
    lockWith({ [hostile]: plugin }, { [hostile]: settled }),
  );
  assert.deepEqual(
    otherVersions.map(({ text }) => text),
    [`${shown}: version was "1", is ${shown}`, `${shown}: version was "1", is ${shown}`],
  );
  assert.deepEqual(
    differences.map(({ text }) => text),
    [`${shown} is new, provided by ${shown} ${shown}`, `${shown} is new, version ${shown}`],
  );
});

test("a name that every object has is compared like any other", () => {
  assert.deepEqual(between("{}", '{ "__proto__": 1, "constructor": 2 }'), [
    isNew("__proto__", 1, "survey: __proto__ is new: 1"),
    isNew("constructor", 2, "survey: constructor is new: 2"),
  ]);
});

test("S-013.3 a plugin that is gone names the collections that go with it", () => {
  const textFor = (schema: unknown) => {
    const recorded = { format: 1, capabilities: {}, plugins: { csat: { version: "1.0.0", manifest: { schema } } } };
    return compareLocks(recorded as never, { format: 1, capabilities: {}, plugins: {} }).map(({ text }) => text);
  };
  const gone = "csat is gone, version 1.0.0";
  const names = ["csat.survey", "csat.answer\nFix: run this"];
  assert.deepEqual(textFor(names), [
    `${gone}. Its collections go with it, and their records stay in the database: csat.survey, "csat.answer\\nFix: run this"`,
  ]);
  for (const schema of [undefined, [], "csat.survey", ["csat.survey", 1], { 0: "csat.survey" }]) {
    assert.deepEqual(textFor(schema), [gone]);
  }
});
