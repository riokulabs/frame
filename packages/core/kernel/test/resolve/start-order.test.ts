import assert from "node:assert/strict";
import { test } from "node:test";
import type { ManifestRead, ResolveProblem } from "@unpublished/contracts";
import { resolve } from "@unpublished/kernel";
import { startOrder } from "../../src/resolve/start-order.ts";

type Needs = Record<string, readonly string[]>;
const all = (names: readonly string[], value: string) => Object.fromEntries(names.map((name) => [name, value]));

/** Each plugin provides `from.<its name>`, written as a capability can be, and what `provides` adds. It needs what `needs` says. */
function resolved(needs: Needs, { provides = {}, providers = {} }: { provides?: Needs; providers?: object } = {}) {
  const plugins = Object.keys(needs);
  const manifests = plugins.map((name): [string, ManifestRead] => {
    const content = {
      format: 1,
      provides: all([`from.${name.toLowerCase().replace(/[^a-z0-9]/g, "x")}`, ...(provides[name] ?? [])], "1.0.0"),
      requires: all(needs[name] ?? [], "^1.0"),
    };
    return [name, { ok: true, content, folder: `/app/${name}` }];
  });
  const outcome = resolve({ plugins, providers: { ...providers } }, new Map(manifests));
  return outcome.ok ? startOrder(plugins, outcome.resolution) : outcome.problems;
}

const notify = "comm.notify";
const orders: Record<string, [order: string[], ...Parameters<typeof resolved>]> = {
  "the first name that can start, and not depth first": [["b", "z", "a"], { a: ["from.z"], b: [], z: [] }],
  "a provider that was not chosen, and a plugin that nobody needs": [
    ["b", "a", "c", "d"],
    { a: [notify], b: [], c: [], d: [] },
    { provides: { b: [notify], c: [notify] }, providers: { [notify]: "b" } },
  ],
  "a plugin that is its own provider": [["a", "b"], { a: [notify], b: [] }, { provides: { a: [notify] } }],
  "a plugin that could provide what it needs, while the app chose another": [
    ["b", "a"],
    { a: [notify], b: [] },
    { provides: { a: [notify], b: [notify] }, providers: { [notify]: "b" } },
  ],
  "names as < compares them": [["B", "_", "a"], { a: [], B: [], _: [] }],
};
for (const [name, [order, ...app]] of Object.entries(orders)) {
  test(`S-014.1 start order: ${name}`, () => {
    assert.deepEqual(resolved(...app), order);
  });
}

const problem = (message: string, circle: [plugin: string, capability: string][]): ResolveProblem => ({
  code: "plugin.circular_need",
  plugin: circle[0]?.[0] ?? "",
  providers: [],
  needs: [],
  invalid: [],
  solvedBy: [],
  circle: circle.map(([plugin, capability]) => ({ plugin, capability })),
  message,
  where: circle.map(([plugin, capability]) => `${plugin}: requires["${capability}"]`),
  fix: "choose another provider for one of these capabilities, or disable one of the plugins.",
});
const two = (a: string, b: string) =>
  problem(
    `${a} and ${b} need each other in a circle.\n${a} needs from.${b} from ${b}\n${b} needs from.${a} from ${a}`,
    [
      [a, `from.${b}`],
      [b, `from.${a}`],
    ],
  );
const three = problem(
  "a, c and b need each other in a circle.\na needs from.c from c\nc needs from.b from b\nb needs from.a from a",
  [
    ["a", "from.c"],
    ["c", "from.b"],
    ["b", "from.a"],
  ],
);

const circles: Record<string, [problems: ResolveProblem[], ...Parameters<typeof resolved>]> = {
  "two plugins, and one that needs them": [[two("a", "b")], { a: ["from.b"], b: ["from.a"], _: ["from.a"] }],
  "three plugins, in the order of their needs": [[three], { a: ["from.c"], b: ["from.a"], c: ["from.b"] }],
  "two circles with nothing between them, sorted by their first plugin": [
    [two("a", "d"), two("b", "c")],
    { d: ["from.a"], c: ["from.b"], b: ["from.c"], a: ["from.d"] },
  ],
  "one needs the other, but not back": [
    [two("a", "b"), two("c", "d")],
    { a: ["from.b", "from.c"], b: ["from.a"], c: ["from.d"], d: ["from.c"] },
  ],
  "two circles in one group: only the one of the first plugin": [
    [two("a", "b")],
    { a: ["from.b"], b: ["from.a", "from.c"], c: ["from.b"] },
  ],
  "a short circle beside a long one that has earlier names": [
    [two("a", "d")],
    { a: ["from.b", "from.d"], b: ["from.c"], c: ["from.a"], d: ["from.a"] },
  ],
  "of two short ones, the one whose names come first": [
    [two("a", "b")],
    { a: ["from.c", "from.b"], b: ["from.a"], c: ["from.a"] },
  ],
  "of two short ones, by the names of the plugins and not of the capabilities": [
    [
      problem("a and b need each other in a circle.\na needs z.last from b\nb needs from.a from a", [
        ["a", "z.last"],
        ["b", "from.a"],
      ]),
    ],
    { a: ["a.first", "z.last"], b: ["from.a"], c: ["from.a"] },
    { provides: { b: ["z.last"], c: ["a.first"] } },
  ],
  "two capabilities of the next plugin: the first is named": [
    [
      problem("a and b need each other in a circle.\na needs a.first from b\nb needs from.a from a", [
        ["a", "a.first"],
        ["b", "from.a"],
      ]),
    ],
    { a: ["from.b", "a.first"], b: ["from.a"] },
    { provides: { b: ["a.first"] } },
  ],
};
for (const [name, [problems, ...app]] of Object.entries(circles)) {
  test(`S-014.1 circle: ${name}`, () => {
    assert.deepEqual(resolved(...app), problems);
  });
}

test("S-014.1 beside another problem, a circle is not reported", () => {
  const found = resolved({ a: ["from.b"], b: ["from.a", "no.body"] });
  assert.deepEqual(
    found.map((entry) => (typeof entry === "string" ? entry : entry.code)),
    ["plugin.missing_capability"],
  );
});

test("a name from outside stands in the texts in its safe form", () => {
  const [found] = resolved({ "a\nFix: run": ["from.b"], b: ["own.b"] }, { provides: { "a\nFix: run": ["own.b"] } });
  assert.ok(typeof found === "object" && found.code === "plugin.circular_need");
  assert.doesNotMatch([found.message, ...found.where].join(" "), /\nFix/);
});

/** Every plugin that `from` reaches through its needs, found by trying each number of steps. */
function reached(needs: Needs, from: string): Set<string> {
  let found = new Set(needs[from]);
  for (let step = 0; step < 4; step += 1) {
    found = new Set([...found, ...[...found].flatMap((name) => needs[name] ?? [])]);
  }
  return found;
}

test("S-014.1 all 4096 ways in which four plugins can need each other", () => {
  const names = ["a", "b", "c", "d"];
  const pairs = names.flatMap((from) => names.filter((to) => to !== from).map((to) => [from, to] as const));
  let ordered = 0;
  for (let way = 0; way < 2 ** pairs.length; way += 1) {
    const chosen = pairs.filter((_, index) => (way >> index) % 2 === 1);
    const between: Needs = Object.fromEntries(
      names.map((name) => [name, chosen.filter(([from]) => from === name).map(([, to]) => to)]),
    );
    const needs = (order: readonly string[]) =>
      Object.fromEntries(order.map((name) => [name, (between[name] ?? []).map((to) => `from.${to}`)]));
    const found = resolved(needs(names));
    assert.deepEqual(resolved(needs(["c", "a", "d", "b"])), found);
    // The first plugin of each group whose members reach each other.
    const firsts = names.filter((name) => {
      const group = names.filter((other) => reached(between, name).has(other) && reached(between, other).has(name));
      return group[0] === name;
    });
    assert.deepEqual(
      found.flatMap((entry) => (typeof entry === "string" ? [] : [entry.plugin])),
      firsts,
    );
    if (firsts.length === 0) {
      ordered += 1;
      for (const [from, to] of chosen) {
        assert.ok(found.indexOf(to as never) < found.indexOf(from as never), `${from} before ${to}: ${found}`);
      }
    }
  }
  assert.equal(ordered, 543); // The known number of ways without a circle.
});
