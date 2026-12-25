// The addresses that a plugin names in its manifest, and the function that answers there (RFC 36 rules 24 and 25).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { LoadProblem } from "@unpublished/contracts";
import { loadApp, lockApp } from "@unpublished/kernel";
import { checkAddresses } from "../../src/load/check-addresses.ts";
import { comparePlugin } from "../../src/load/compare-plugin.ts";
import { appWith, lockOf, plugin, ranIn } from "../support/lockable-apps.ts";

const check = (plugins: Record<string, unknown>) =>
  checkAddresses(Object.entries(plugins).map(([name, answers]) => ({ name, manifest: { answers } })));
const addresses = (count: number) => Array.from({ length: count }, (_, at) => `/a${at}`);
const taken = (plugins: string[], message: string, where: string[]): LoadProblem => ({
  code: "plugin.address_taken",
  plugins,
  message: `${message} Some requests would be for both.`,
  where,
  fix: "disable one of the two plugins.",
});

test("RFC 36 rule 24: 1 to 10 addresses with 1 to 4 parts each", () => {
  for (const answers of [
    undefined,
    addresses(1),
    addresses(10),
    ["/a/b/c/d"],
    ["/api/v1", "/-", "/0", "/web-hooks"],
    ["/api/w", "/www"],
    // Of one plugin, so no other is in the way.
    ["/api", "/api/ping"],
  ]) {
    assert.deepEqual(check({ ping: answers }), [], JSON.stringify(answers));
  }
});

test("RFC 36 rule 24: refuses what is no list of addresses, each wrong one at its place", () => {
  const refused = (place: string, message: string, fix: string): LoadProblem => ({
    code: "plugin.invalid_manifest",
    plugins: ["ping"],
    message: `The manifest of ping ${message}`,
    where: [`ping: ${place}`],
    fix: `tell the author of ping: ${fix}`,
  });
  const list = '"answers" is a list of 1 to 10 addresses, or is left out.';
  assert.deepEqual(check({ ping: "/api" }), [refused("answers", 'has the addresses "/api", which are no list.', list)]);
  for (const count of [0, 11]) {
    assert.deepEqual(check({ ping: addresses(count) }), [
      refused("answers", `has a list of ${count} addresses.`, list),
    ]);
  }
  const wrong = [
    "/a/b/c/d/e",
    "/Api",
    "/w/x",
    "/w",
    "/.x",
    "/",
    "api",
    "/api/",
    "//api",
    "/a_b",
    "/a%20b",
    "/api\n",
    5,
  ];
  const address =
    'an address is "/" and a name, up to four times, such as "/api/ping". A name has only letters from a to z, ' +
    'digits and hyphens, and the first one is not "w".';
  for (const value of wrong) {
    const shown = JSON.stringify(value);
    assert.deepEqual(
      check({ ping: ["/api", value] }),
      [refused("answers[1]", `has the address ${shown}, which cannot be one.`, address)],
      shown,
    );
  }
});

test("RFC 36 rule 24: two plugins never answer at one address, nor one below the other", () => {
  assert.deepEqual(check({ b: ["/api/ping"], a: ["/x", "/api/ping"] }), [
    taken(["a", "b"], "a answers at /api/ping, and b at /api/ping.", ["a: answers[1]", "b: answers[0]"]),
  ]);
  assert.deepEqual(check({ a: ["/api/ping/x"], b: ["/api/ping"] }), [
    taken(["a", "b"], "a answers at /api/ping/x, and b at /api/ping.", ["a: answers[0]", "b: answers[0]"]),
  ]);
  // Whole parts are compared.
  assert.deepEqual(check({ a: ["/api/ping"], b: ["/api/pinger"], c: ["/ping"], d: ["/api/pin"] }), []);
});

test("RFC 36 rule 24: of three plugins, each two are named, once with all their places", () => {
  assert.deepEqual(check({ a: ["/api"], b: ["/api"], c: ["/api/x", "/api/y"] }), [
    taken(["a", "b"], "a answers at /api, and b at /api.", ["a: answers[0]", "b: answers[0]"]),
    taken(["a", "c"], "a answers at /api, and c at /api/x.", ["a: answers[0]", "c: answers[0]", "c: answers[1]"]),
    taken(["b", "c"], "b answers at /api, and c at /api/x.", ["b: answers[0]", "c: answers[0]", "c: answers[1]"]),
  ]);
});

test("RFC 36 rule 25: addresses and the function that answers belong together", () => {
  const compare = (code: object, manifest: object) =>
    comparePlugin(
      {
        ...{ name: "ping", code: { key: "ping", ...code }, brought: { entries: [], others: [] } },
        manifest: { format: 1, key: "ping", ...manifest },
      },
      () => false,
    );
  const mismatch = (name: string, message: string, repair: string): LoadProblem => ({
    code: "plugin.manifest_mismatch",
    plugins: ["ping"],
    message,
    where: [`ping: ${name}`],
    fix: `if the plugin is yours, ${repair}. Otherwise tell its author.`,
  });
  const answers = ["/api/ping"];
  const [answer, describe] = [() => undefined, () => undefined];
  assert.deepEqual(compare({ answer }, { answers }), []);
  assert.deepEqual(compare({ answer, describe }, { answers }), []);
  assert.deepEqual(compare({}, {}), []);
  const names = 'The manifest of ping names addresses in "answers", but';
  assert.deepEqual(compare({}, { answers }), [
    mismatch(
      "answer",
      `${names} its code has no function "answer".`,
      'write "answer" in its code as a function, or take "answers" out',
    ),
  ]);
  for (const name of ["answer", "describe"]) {
    assert.deepEqual(
      compare({ answer, [name]: "yes" }, { answers }),
      [
        mismatch(
          name,
          `${names} its code has no function "${name}".`,
          `write "${name}" in its code as a function, or take "answers" out`,
        ),
      ],
      name,
    );
    assert.deepEqual(
      compare({ [name]: answer }, {}),
      [
        mismatch(
          name,
          `The code of ping has "${name}", and its manifest names no address in "answers".`,
          `add "answers" to plugin.manifest.json, or take "${name}" out of its code`,
        ),
      ],
      name,
    );
  }
});

test("RFC 36 rule 24: a wrong or taken address stops the start and the lock before any code of a plugin runs", async () => {
  for (const [others, code] of [
    [["/api/ping/x"], "plugin.address_taken"],
    [["/w/x"], "plugin.invalid_manifest"],
  ] as const) {
    const app = appWith({
      ping: plugin("1.0.0", "ping", { answers: ["/api/ping"] }),
      pong: plugin("1.0.0", "pong", { answers: others }),
    });
    for (const outcome of [await loadApp(app), await lockApp(app)]) {
      assert.deepEqual(outcome.ok ? [] : outcome.problems.map((problem) => problem.code), [code]);
    }
    assert.deepEqual(ranIn(app), []);
  }
});

test("S-013.1 the lock file has a line for each address of a plugin", async () => {
  const app = appWith({ ping: plugin("1.0.0", "ping", { answers: ["/api/ping", "/hooks"] }) });
  assert.ok((await lockApp(app)).ok);
  const lines = lockOf(app)
    .split("\n")
    .map((line) => line.trim());
  assert.ok(lines.includes('"/api/ping",') && lines.includes('"/hooks"'), lockOf(app));
});
