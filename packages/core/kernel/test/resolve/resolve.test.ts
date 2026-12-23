import assert from "node:assert/strict";
import { test } from "node:test";
import type { AppPlugins, ManifestRead } from "@unpublished/contracts";
import { resolve } from "@unpublished/kernel";
import { whatIsWrong } from "../support/what-is-wrong.ts";

type Names = Record<string, string>;
const offers = (provides: Names, requires: Names = {}) => ({ provides, requires });
const needs = (requires: Names) => ({ requires });

const mailA = offers({ "comm.notify": "1.2.0" });
const mailB = offers({ "comm.notify": "1.3.0" });
const survey = needs({ "comm.notify": "^1.0" });

/** Resolves an app in which all of `manifests` are enabled, unless `app` says something else. */
function resolved(manifests: Record<string, object>, app: Partial<AppPlugins> = {}) {
  const read = Object.entries(manifests).map(([name, content]): [string, ManifestRead] => [
    name,
    { ok: true, content: { format: 1, ...content }, folder: `/app/node_modules/${name}` },
  ]);
  return whatIsWrong(resolve({ plugins: Object.keys(manifests), ...app }, new Map(read)));
}

test("S-001.1 the only provider is settled without a choice, for declared and undeclared capabilities", () => {
  for (const name of ["comm.notify", "nobody.declared-this"]) {
    assert.deepEqual(resolved({ survey: needs({ [name]: "^1.0" }), "mail-a": offers({ [name]: "1.2.0" }) }), {
      ok: true,
      resolution: {
        capabilities: [{ name, provider: "mail-a", version: "1.2.0" }],
        needs: [{ capability: name, plugin: "survey", range: "^1.0" }],
      },
    });
  }
});

test("S-001.2 a chosen provider is settled, whoever else provides the capability", () => {
  const plugins = { "mail-a": mailA, "mail-b": mailB, survey };
  for (const [provider, version] of [
    ["mail-a", "1.2.0"],
    ["mail-b", "1.3.0"],
  ] as const) {
    assert.deepEqual(resolved(plugins, { providers: { "comm.notify": provider } }), {
      ok: true,
      resolution: {
        capabilities: [{ name: "comm.notify", provider, version }],
        needs: [{ capability: "comm.notify", plugin: "survey", range: "^1.0" }],
      },
    });
  }
});

const chosen = (plugin: string) => ({ providers: { "comm.notify": plugin } });
const problem = (code: string, choice?: string) => ({
  code,
  capability: "comm.notify",
  ...(choice === undefined ? {} : { chosen: choice }),
  invalid: [],
});

const refused: Record<string, [manifests: Record<string, object>, app: Partial<AppPlugins>, problem: object]> = {
  "a choice that is not enabled, although another plugin provides it": [
    { "mail-a": mailA, "mail-b": mailB, survey },
    { plugins: ["mail-a", "survey"], ...chosen("mail-b") },
    problem("plugin.invalid_choice", "mail-b"),
  ],
  "a choice that does not provide it, for a capability that stands nowhere else": [
    { survey: {} },
    chosen("survey"),
    problem("plugin.invalid_choice", "survey"),
  ],
  "a need and no provider": [{ survey }, {}, problem("plugin.missing_capability")],
  "two providers, no choice and nobody who needs it": [
    { "mail-a": mailA, "mail-b": mailB },
    {},
    problem("plugin.several_providers"),
  ],
  "a choice that does not fit every need, although another one would": [
    { "mail-a": mailA, "mail-b": mailB, survey: needs({ "comm.notify": "^1.3" }), alerts: survey },
    chosen("mail-a"),
    problem("plugin.incompatible_capability", "mail-a"),
  ],
  "a wrong choice and no provider: only the choice": [
    { survey },
    chosen("mail-a"),
    problem("plugin.invalid_choice", "mail-a"),
  ],
  "two providers of which none fits: only that there are two": [
    { "mail-a": mailA, "mail-b": mailB, survey: needs({ "comm.notify": "^2.0" }) },
    {},
    problem("plugin.several_providers"),
  ],
};

for (const [name, [manifests, app, expected]] of Object.entries(refused)) {
  test(`RFC 8 rule 25 refuses ${name}`, () => {
    assert.deepEqual(resolved(manifests, app), { ok: false, problems: [expected] });
  });
}

test("S-001.5 one run reports every capability with a problem, and gives no resolution", () => {
  assert.deepEqual(
    resolved({
      "mail-a": mailA,
      "mail-b": mailB,
      survey: needs({ "comm.notify": "^1.0", "ai.model": "^1.0", "a.b": "*" }),
      c: offers({ "a.b": "1.0.0" }),
    }),
    {
      ok: false,
      problems: [
        { code: "plugin.missing_capability", capability: "ai.model", invalid: [] },
        problem("plugin.several_providers"),
      ],
    },
  );
});

test("S-001.2 the order of the plugins changes nothing, and a plugin that stands twice counts once", () => {
  const good = {
    "a-b": offers({ "x.two": "1.0.0", "x.one": "1.0.0" }, { "y.one": "^1.0" }),
    a: offers({ "y.one": "1.1.0" }, { "x.two": "^1.0", "x.one": "^1.0" }),
    B: needs({ "x.two": "*", "y.one": "1.1.0" }),
  };
  const bad = {
    "a-b": offers({ "x.two": "1.0.0" }, { "x.one": "^1.0" }),
    a: offers({ "x.two": "1.1.0" }),
    B: needs({ "x.two": "*", "x.one": "*" }),
  };
  const orders = [
    ["a-b", "a", "B"],
    ["a-b", "B", "a"],
    ["a", "a-b", "B"],
    ["a", "B", "a-b"],
    ["B", "a-b", "a"],
    ["B", "a", "a-b"],
    ["B", "a", "a-b", "a"],
  ];
  for (const plugins of orders) {
    assert.deepEqual(resolved(good, { plugins }), {
      ok: true,
      resolution: {
        capabilities: [
          { name: "x.one", provider: "a-b", version: "1.0.0" },
          { name: "x.two", provider: "a-b", version: "1.0.0" },
          { name: "y.one", provider: "a", version: "1.1.0" },
        ],
        needs: [
          { capability: "x.one", plugin: "a", range: "^1.0" },
          { capability: "x.two", plugin: "B", range: "*" },
          { capability: "x.two", plugin: "a", range: "^1.0" },
          { capability: "y.one", plugin: "B", range: "1.1.0" },
          { capability: "y.one", plugin: "a-b", range: "^1.0" },
        ],
      },
    });
    assert.deepEqual(resolved(bad, { plugins }), {
      ok: false,
      problems: [
        { code: "plugin.missing_capability", capability: "x.one", invalid: [] },
        { code: "plugin.several_providers", capability: "x.two", invalid: [] },
      ],
    });
  }
});

test("RFC 8 rule 22: a version fits a need as npm reads it", () => {
  for (const [range, version, fits] of [
    ["^1.2", "1.2.0", true],
    ["^1.2", "1.9.0", true],
    ["^1.2", "2.0.0", false],
    ["^0.3", "0.3.5", true],
    ["^0.3", "0.4.0", false],
    ["^1.0", "1.3.0-beta.1", false],
  ] as const) {
    const outcome = resolved({
      "mail-a": offers({ "comm.notify": version }),
      survey: needs({ "comm.notify": range }),
    });
    assert.equal(outcome.ok, fits, `${version} for ${range}`);
  }
});
