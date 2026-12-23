import assert from "node:assert/strict";
import { test } from "node:test";
import { manifestWith, placesOf, read, valuesIn, valuesOf } from "../support/settings-app.ts";

const inConfig = (steps: string) => `app.config.json: settings${steps}`;
const mail = (name: string) => `["mail-a"]["${name}"]`;

test("S-012.2 a setting comes from the first place that has it, and is taken whole", async () => {
  const environment = { APP__MAIL_A__PORT: "1", APP__MAIL_A__HOSTS: '["a"]' };
  const file = JSON.stringify({ "mail-a": { port: 2, hosts: ["b", "c"] } });
  const config = { "mail-a": { port: 3, hosts: ["d", "e", "f"] } };
  for (const [places, port, hosts] of [
    [{ environment, file, config }, 1, ["a"]],
    [{ file, config }, 2, ["b", "c"]],
    [{ config }, 3, ["d", "e", "f"]],
    [{}, 587, undefined],
  ] as const) {
    const expected = { port: { value: port }, ...(hosts === undefined ? {} : { hosts: { value: hosts } }) };
    assert.deepEqual(await valuesOf(places), expected);
  }
});

test("S-012.2 each plugin has its settings under the name of its package", async () => {
  const { outcome } = await read({ config: { survey: { delayHours: 2 } } });
  assert.ok(outcome.ok);
  assert.deepEqual([...outcome.settings.keys()], ["@kite/mail", "@kite/survey"]);
  assert.deepEqual(valuesIn(outcome.settings.get("@kite/survey")), { delayHours: { value: 2 } });
});

test("RFC 10 rule 15: a default counts also when it is false or 0", async () => {
  const properties = { isOpen: { type: "boolean", default: false }, rate: { type: "number", default: 0 } };
  const plugins = new Map([["a", manifestWith("a", properties, ["isOpen", "rate"])]]);
  assert.deepEqual(await valuesOf({ plugins }, "a"), { isOpen: { value: false }, rate: { value: 0 } });
});

test("RFC 10 rule 16: a wrong value is reported also when another place overrides it", async () => {
  const found = await placesOf({
    environment: { APP__MAIL_A__PORT: "25" },
    file: '{"mail-a":{"port":"x"}}',
    config: { "mail-a": { port: 0 } },
  });
  assert.deepEqual(found, [
    `settings.invalid_value ${inConfig(mail("port"))}`,
    `settings.invalid_value FILE: ${mail("port")}`,
  ]);
});

test("S-012.2 what no plugin states is unknown, and a close name is suggested", async () => {
  const app = (properties: string[]) =>
    new Map([["a", manifestWith("survey", Object.fromEntries(properties.map((name) => [name, { type: "string" }])))]]);
  for (const [names, given, suggestion] of [
    [["delayHours"], { delayHour: "x" }, "delayHours"],
    // Equally close: the first one in the order of "<".
    [["port", "host"], { post: "x" }, "host"],
    [["host", "port"], { post: "x" }, "host"],
    // One letter counts more than two.
    [["fort", "port"], { ports: "x" }, "port"],
    [["host"], { hots: "x", host: "y" }, undefined],
    [["host"], { hots: "x" }, "host"],
    [["host"], { hoooost: "x" }, undefined],
    [["host"], { constructor: "x" }, undefined],
  ] as const) {
    const { outcome } = await read({ config: { survey: given }, plugins: app([...names]) });
    const wrong = Object.keys(given)[0] ?? "";
    assert.deepEqual(outcome, {
      ok: false,
      problems: [
        {
          code: "settings.unknown",
          plugins: ["a"],
          message: `survey has no setting "${wrong}".`,
          where: [inConfig(`["survey"]["${wrong}"]`)],
          fix: suggestion === undefined ? "take it out." : `write "${suggestion}", or take it out.`,
        },
      ],
    });
  }
});

test("S-012.2 a key that no plugin has is unknown in the configuration", async () => {
  const problem = (where: string, key: string, fix: string) => ({
    code: "settings.unknown",
    plugins: [],
    message: `No plugin of this app has the key "${key}".`,
    where: [where],
    fix,
  });
  // In the configuration, the plugins do not stand under "settings", so there the name is unknown.
  const { outcome } = await read({ config: { "mail-b": 1, plugins: [], surveys: {}, survey: {} } });
  assert.deepEqual(outcome, {
    ok: false,
    problems: [
      problem(inConfig('["mail-b"]'), "mail-b", 'write "mail-a", or take it out.'),
      problem(inConfig('["plugins"]'), "plugins", "take it out."),
      problem(inConfig('["surveys"]'), "surveys", "take it out."),
    ],
  });
});

test("S-012.2 says that the plugins and the providers are the same on every computer", async () => {
  const environment = { APP__PLUGINS: "[]", APP__PLUGINS__0: "x", APP__PROVIDERS: "{}", APP__PROVIDERS__X: "y" };
  const { outcome, path } = await read({ file: '{"providers":{},"plugins":["mail-a"]}', environment });
  const problem = (where: string, name: "plugins" | "providers") => ({
    code: "settings.unknown",
    plugins: [],
    message: `The ${name} of an app are the same on every computer, so they cannot be chosen here.`,
    where: [where],
    fix: `take it out, and choose them under "${name}" in app.config.json.`,
  });
  assert.deepEqual(outcome, {
    ok: false,
    problems: [
      problem(`${path}: ["plugins"]`, "plugins"),
      problem(`${path}: ["providers"]`, "providers"),
      problem("environment: APP__PLUGINS", "plugins"),
      problem("environment: APP__PLUGINS__0", "plugins"),
      problem("environment: APP__PROVIDERS", "providers"),
      problem("environment: APP__PROVIDERS__X", "providers"),
    ],
  });
});

test("a plugin may have the key `plugins`", async () => {
  const plugins = new Map([["@kite/p", manifestWith("plugins", { port: { type: "integer" } })]]);
  for (const given of [{ file: '{"plugins":{"port":1}}' }, { environment: { APP__PLUGINS__PORT: "1" } }]) {
    const { outcome } = await read({ ...given, plugins });
    assert.deepEqual(outcome.ok && outcome.settings.get("@kite/p")?.get("port"), 1);
  }
  const { outcome } = await read({ environment: { APP__PLUGINS__PROT: "1" }, plugins });
  assert.deepEqual(outcome.ok || outcome.problems.map(({ plugins: of, fix }) => [of, fix]), [
    [["@kite/p"], 'write "APP__PLUGINS__PORT", or take it out.'],
  ]);
});

test("S-012.2 no name reaches what every object has", async () => {
  const text = '{"__proto__":{"port":1},"mail-a":{"__proto__":{"port":2},"constructor":1}}';
  const expected = (before: string) =>
    ['["__proto__"]', mail("__proto__"), mail("constructor")].map((steps) => `settings.unknown ${before}${steps}`);
  assert.deepEqual(await placesOf({ config: JSON.parse(text), file: text }), [
    ...expected(inConfig("")),
    ...expected("FILE: "),
  ]);
  assert.equal("port" in {}, false);
});

test("S-012.1 a required setting without a value is missing, but not while the file cannot be used", async () => {
  const text = { type: "string" };
  const plugins = new Map([
    [
      "@kite/b",
      manifestWith("b", { user: text, hostName: text, other: { ...text, default: "x" } }, [
        "user",
        "hostName",
        "other",
      ]),
    ],
    ["@kite/a", manifestWith("a-b", { host: { ...text, secret: true } }, ["host"])],
  ]);
  const problem = (plugin: string, key: string, name: string, variable: string) => ({
    code: "settings.missing",
    plugins: [plugin],
    message: `${key} needs the setting "${name}", and it has no value.`,
    where: [inConfig(`["${key}"]["${name}"]`)],
    fix: `write it there, or in the variable ${variable}.`,
  });
  assert.deepEqual((await read({ plugins })).outcome, {
    ok: false,
    problems: [
      problem("@kite/a", "a-b", "host", "APP__A_B__HOST"),
      problem("@kite/b", "b", "hostName", "APP__B__HOST_NAME"),
      problem("@kite/b", "b", "user", "APP__B__USER"),
    ],
  });
  assert.deepEqual(await placesOf({ plugins, file: "[]" }), ["settings.file_not_loaded FILE"]);
  // A value that is there and wrong is not missing.
  const config = { b: { hostName: 5, user: "x" }, "a-b": { host: "env:A" } };
  assert.deepEqual(await placesOf({ plugins, config, environment: { A: "x" } }), [
    `settings.invalid_value ${inConfig('["b"]["hostName"]')}`,
  ]);
});

test("RFC 10 rule 10: a wrong manifest is reported, and no value of that plugin is checked", async () => {
  const plugins = new Map([
    ["@kite/b", { ...manifestWith("b", {}), settings: { type: "object", properties: { port: { type: "marked" } } } }],
    ["@kite/a", manifestWith("a", { port: { type: "integer" } })],
  ]);
  const part = { a: { port: "x" }, b: { port: "x", other: 1 } };
  const environment = { APP__B__OTHER: "x", APP__A__OTHER: "x" };
  // Its key is known all the same.
  const near = await read({ plugins, config: { bb: {}, a: {} } });
  assert.match(JSON.stringify(near.outcome), /write \\"b\\", or take it out/);
  assert.deepEqual(await placesOf({ plugins, config: part, file: JSON.stringify(part), environment }), [
    'plugin.invalid_manifest @kite/b: settings["properties"]["port"]["type"]',
    `settings.invalid_value ${inConfig('["a"]["port"]')}`,
    'settings.invalid_value FILE: ["a"]["port"]',
    "settings.unknown environment: APP__A__OTHER",
  ]);
});

test("RFC 10 rules 40 and 42: one run reports everything in order, and shows no value", async () => {
  const text = { type: "string" };
  const plugins = new Map([
    ["z", manifestWith("a", { host: text, port: { type: "integer" }, need: text }, ["need"])],
    ["y", manifestWith("b", { list: { type: "array", items: { type: "integer" } }, need: text }, ["need"])],
    ["x", { ...manifestWith("c", {}), settings: { type: "marked", properties: { a: { type: "marked" } } } }],
    ["w", { ...manifestWith("d", {}), settings: "marked" }],
  ]);
  const list = Array.from({ length: 11 }, (_, index) => (index === 2 || index === 10 ? "marked" : index));
  const part = { b: { list, "li\nst": "marked" }, a: { port: "marked", host: "file:/marked" }, "0": "marked", c: 1 };
  const environment = {
    APP__B__LIST: "marked",
    APP__A__PORT: "marked",
    APP__MORE: "marked",
    APP__A__HOST: "env:marked",
  };
  const inPlaces = (before: string) => [
    `settings.unknown ${before}["0"]`,
    `settings.invalid_value ${before}["a"]["host"]`,
    `settings.invalid_value ${before}["a"]["port"]`,
    `settings.unknown ${before}["b"]["li\\nst"]`,
    `settings.invalid_value ${before}["b"]["list"][10]`,
    `settings.invalid_value ${before}["b"]["list"][2]`,
  ];
  const inManifests = [
    "plugin.invalid_manifest w: settings",
    'plugin.invalid_manifest x: settings["properties"]["a"]["type"]',
    'plugin.invalid_manifest x: settings["type"]',
  ];
  const inEnvironment = [
    "settings.invalid_value environment: APP__A__HOST",
    "settings.invalid_value environment: APP__A__PORT",
    "settings.invalid_value environment: APP__B__LIST",
    "settings.unknown environment: APP__MORE",
  ];
  const places = { plugins, config: part, environment };
  assert.deepEqual(await placesOf({ ...places, file: JSON.stringify(part) }), [
    ...inManifests,
    ...inPlaces(inConfig("")),
    ...inPlaces("FILE: "),
    ...inEnvironment,
    `settings.missing ${inConfig('["a"]["need"]')}`,
    `settings.missing ${inConfig('["b"]["need"]')}`,
  ]);
  const broken = { ...places, file: '{"a": marked' };
  assert.deepEqual(await placesOf(broken), [
    ...inManifests,
    "settings.file_not_loaded FILE:1:7",
    ...inPlaces(inConfig("")),
    ...inEnvironment,
  ]);
  for (const { outcome } of [await read({ ...places, file: JSON.stringify(part) }), await read(broken)]) {
    assert.doesNotMatch(JSON.stringify(outcome), /marked/);
  }
});
