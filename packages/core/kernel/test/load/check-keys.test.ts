import assert from "node:assert/strict";
import { test } from "node:test";
import type { LoadProblem } from "@unpublished/contracts";
import { checkKeys } from "../../src/load/check-keys.ts";

const check = (plugins: Record<string, object>) =>
  checkKeys(Object.entries(plugins).map(([name, manifest]) => ({ name, manifest: { format: 1, ...manifest } })));

const wrongKey = (plugin: string, message: string): LoadProblem => ({
  code: "plugin.invalid_manifest",
  plugins: [plugin],
  message,
  where: [`${plugin}: key`],
  fix: `tell the author of ${plugin}: a key starts with a letter from a to z and goes on with these, digits and hyphens, 64 characters at most.`,
});
const wrongModule = (plugin: string, message: string): LoadProblem => ({
  code: "plugin.invalid_manifest",
  plugins: [plugin],
  message,
  where: [`${plugin}: module`],
  fix:
    `tell the author of ${plugin}: "module" is "./" and the path of the code below the plugin's folder. Its names have ` +
    "only letters from a to z, digits and . _ - + @, and the last one ends in .js, .mjs or .ts.",
});
const module = "./index.js";

test("S-011.2, RFC 9 rule 19: a key that is one, and what is none", () => {
  for (const key of ["a", "mail-a", "a1-"]) {
    assert.deepEqual(check({ mail: { key, module } }), [], key);
  }
  assert.deepEqual(check({ mail: { module } }), [wrongKey("mail", "The manifest of mail has no key.")]);
  const refused: [key: unknown, shown: string][] = [
    ["", '""'],
    ["Mail", '"Mail"'],
    ["1a", '"1a"'],
    ["-a", '"-a"'],
    ["a_b", '"a_b"'],
    ["a\n", '"a\\n"'],
    ["a\u200b", '"a\\u200b"'],
    [7, "7"],
    [null, "null"],
    [["mail"], '["mail"]'],
  ];
  for (const [key, shown] of refused) {
    assert.deepEqual(
      check({ mail: { key, module } }),
      [wrongKey("mail", `The manifest of mail has the key ${shown}, which cannot be one.`)],
      shown,
    );
  }
});

test("RFC 9 rules 20 and 21: a key of the framework is refused, and not named as a duplicate as well", () => {
  const reserved = (plugin: string, key: string): LoadProblem => ({
    ...wrongKey(
      plugin,
      `The manifest of ${plugin} has the key "${key}", which belongs to the framework or to the app.`,
    ),
    fix: `tell the author of ${plugin}: the plugin needs a key of its own.`,
  });
  assert.deepEqual(check({ b: { key: "app", module }, a: { key: "app", module } }), [
    reserved("a", "app"),
    reserved("b", "app"),
  ]);
  assert.deepEqual(check({ a: { key: "core", module }, b: { key: "sys", module } }), [
    reserved("a", "core"),
    reserved("b", "sys"),
  ]);
});

test("RFC 9 rule 21: a key that several plugins have is one problem, at the first of them", () => {
  const [mail, sms] = [
    { key: "mail", module },
    { key: "sms", module },
  ];
  assert.deepEqual(
    check({ c: mail, q: sms, b: { key: "other" }, a: mail, p: sms, "@x/d": mail, "@y/e": { key: "e" } }),
    [
      {
        code: "plugin.duplicate_key",
        plugins: ["@x/d", "a", "c"],
        message: "3 plugins have the key mail: @x/d, a, c.",
        where: ["@x/d: key", "a: key", "c: key"],
        fix: "disable all of them but one.",
      },
      wrongModule("@y/e", "The manifest of @y/e does not say where its code is."),
      wrongModule("b", "The manifest of b does not say where its code is."),
      {
        code: "plugin.duplicate_key",
        plugins: ["p", "q"],
        message: "2 plugins have the key sms: p, q.",
        where: ["p: key", "q: key"],
        fix: "disable all of them but one.",
      },
    ],
  );
});

test("S-011.2, RFC 9 rule 22: paths of the code, and what is none", () => {
  for (const path of ["./index.js", "./dist/a.b/i-1_2+@x.mjs", "./src/index.ts", "./..a/...js"]) {
    assert.deepEqual(check({ mail: { key: "mail", module: path } }), [], path);
  }
  const refused = [
    ...["index.js", "/a.js", "./../a.js", "./a/../b.js", "./%2e%2e/a.js", ".\\a.js", "./a//b.js", "./a/./b.js"],
    ...["./a.js/", "./a.cjs", "./a.json", "./a.JS", "./a b.js", "./a.js?x", "./a.js\n", "", "./", ["./index.js"], null],
  ];
  for (const path of refused) {
    const shown = JSON.stringify(path);
    assert.deepEqual(
      check({ mail: { key: "mail", module: path } }),
      [wrongModule("mail", `The manifest of mail has the module ${shown}, which is no path of its code.`)],
      shown,
    );
  }
});

test("RFC 9 rules 23 and 42: one run reports everything, by package and then by rule, for any order of the plugins", () => {
  const plugins = { b: { key: "B" }, a: { module: "../a.js" }, c: { key: "c", module } };
  const expected = [
    wrongKey("a", "The manifest of a has no key."),
    wrongModule("a", 'The manifest of a has the module "../a.js", which is no path of its code.'),
    wrongKey("b", 'The manifest of b has the key "B", which cannot be one.'),
    wrongModule("b", "The manifest of b does not say where its code is."),
  ];
  assert.deepEqual(check(plugins), expected);
  assert.deepEqual(check(Object.fromEntries(Object.entries(plugins).reverse())), expected);
});

test("RFC 8 rule 49: only an entry of its own is a key", () => {
  const inherited = Object.create({ key: "mail", module }) as Record<string, unknown>;
  assert.equal(checkKeys([{ name: "mail", manifest: inherited }]).length, 2);
});

test("RFC 9 rule 19: a key has at most 64 characters", () => {
  const long = "a".repeat(64);
  assert.deepEqual(check({ mail: { key: long, module } }), []);
  assert.deepEqual(check({ mail: { key: `${long}a`, module } }), [
    wrongKey("mail", `The manifest of mail has the key "${long}a", which cannot be one.`),
  ]);
});
