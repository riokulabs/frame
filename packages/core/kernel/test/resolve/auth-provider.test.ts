// Who signs people in is always chosen by the app (RFC 45 rules 2 and 3).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AppPlugins, ManifestRead } from "@unpublished/contracts";
import { resolve } from "@unpublished/kernel";

const auth = (version = "1.0.0") => ({ provides: { "core.auth": version } });
const needs = (range: unknown) => ({ requires: { "core.auth": range } });
const choose = (plugin: string) => ({ "core.auth": plugin });

function resolved(manifests: Record<string, object>, providers?: AppPlugins["providers"]) {
  const read = Object.entries(manifests).map(([name, content]): [string, ManifestRead] => [
    name,
    { ok: true, content: { format: 1, framework: "~0.0.0", ...content }, folder: `/app/node_modules/${name}` },
  ]);
  const app = { plugins: Object.keys(manifests), ...(providers === undefined ? {} : { providers }) };
  return resolve(app, new Map(read), "0.0.0");
}
/** Each problem as its code, its text, its places and its fix. */
function problemsOf(...given: Parameters<typeof resolved>) {
  const outcome = resolved(...given);
  return outcome.ok ? [] : outcome.problems.map(({ code, message, where, fix }) => ({ code, message, where, fix }));
}
const capabilitiesOf = (...given: Parameters<typeof resolved>) => {
  const outcome = resolved(...given);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.resolution.capabilities;
};

test("RFC 45 rule 2: a chosen plugin signs people in, whoever else could", () => {
  const settled = [{ name: "core.auth", provider: "auth-a", version: "1.0.0" }];
  assert.deepEqual(capabilitiesOf({ "auth-a": auth() }, choose("auth-a")), settled);
  assert.deepEqual(capabilitiesOf({ "auth-a": auth(), "auth-b": auth() }, choose("auth-a")), settled);
});

test("RFC 45 rule 2: an app without any plugin for it starts", () => {
  assert.deepEqual(capabilitiesOf({ survey: {} }), []);
});

test("RFC 45 rule 2: a plugin that nobody chose signs nobody in, also when it is the only one", () => {
  assert.deepEqual(problemsOf({ "auth-a": auth() }), [
    {
      code: "plugin.not_chosen",
      message:
        "auth-a 1.0.0 can sign people in, and the app does not say that it may.\n" +
        "Whoever provides core.auth lets people in, so it is never taken without a choice.",
      where: ['app: providers["core.auth"]'],
      fix: 'write "core.auth": "auth-a" under "providers", or take it out of the plugins.',
    },
  ]);
  assert.deepEqual(problemsOf({ "auth-b": auth("2.0.0"), "auth-a": auth() }), [
    {
      code: "plugin.not_chosen",
      message:
        "auth-a 1.0.0 and auth-b 2.0.0 can sign people in, and the app does not say which one may.\n" +
        "Whoever provides core.auth lets people in, so it is never taken without a choice.",
      where: ['app: providers["core.auth"]'],
      fix: 'write "core.auth": "<plugin>" under "providers" with the name of one of them, or take them out of the plugins.',
    },
  ]);
});

test("RFC 45 rule 2: a choice that is disabled or cannot do it is refused as for each capability", () => {
  for (const [manifests, choice] of [
    [{ survey: {} }, "auth-a"],
    [{ survey: {}, "auth-b": auth() }, "auth-a"],
    [{ survey: {}, "auth-b": auth() }, "survey"],
  ] as const) {
    assert.deepEqual(
      problemsOf(manifests, choose(choice)).map(({ code }) => code),
      ["plugin.invalid_choice"],
    );
  }
});

test("RFC 45 rule 3: no plugin may need it, chosen or not and whatever the range", () => {
  for (const range of ["^1.0", "*", "latest"]) {
    const expected = [
      {
        code: "plugin.invalid_manifest",
        message: "survey needs core.auth, and only the framework may call that.",
        where: ['survey: requires["core.auth"]'],
        fix: 'take "core.auth" out of "requires".',
      },
    ];
    assert.deepEqual(problemsOf({ survey: needs(range), "auth-a": auth() }, choose("auth-a")), expected);
    assert.deepEqual(problemsOf({ survey: needs(range), "auth-a": auth() }), expected);
    assert.deepEqual(problemsOf({ survey: needs(range) }), expected);
  }
  const [both] = problemsOf({ survey: needs("^1.0"), "auth-a": auth("^1.0") });
  assert.equal(
    both?.fix,
    'write an exact version such as 1.2.0 under "provides", and take "core.auth" out of "requires".',
  );
});

test("RFC 8 rule 24: each other capability still takes its only provider without a choice", () => {
  assert.deepEqual(capabilitiesOf({ mail: { provides: { "core.authors": "1.0.0" } } }), [
    { name: "core.authors", provider: "mail", version: "1.0.0" },
  ]);
});
