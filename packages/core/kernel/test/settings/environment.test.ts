import assert from "node:assert/strict";
import { test } from "node:test";
import { manifestWith, placesOf, read, valuesOf } from "../support/settings-app.ts";

test("S-012.2 a variable that starts with APP__ belongs to a setting, and others are ignored", async () => {
  const value = { type: "string" };
  const plugins = new Map([
    ["@kite/a", manifestWith("a", { someName: value })],
    ["@kite/b", manifestWith("a--", { someName: value })],
  ]);
  const environment = { APP__A__SOME_NAME: "1", APP__A____SOME_NAME: "2" };
  assert.deepEqual(await valuesOf({ environment, plugins }, "@kite/a"), { someName: { value: "1" } });
  assert.deepEqual(await valuesOf({ environment, plugins }, "@kite/b"), { someName: { value: "2" } });
  const ignored = { APP_PORT: "1", APPS__A__B: "1", app__a__some_name: "1", APP__A__OTHER: undefined, PATH: "/bin" };
  assert.deepEqual(await placesOf({ environment: ignored, plugins }), []);
});

test("S-012.2 a variable that no setting has is unknown, and names the plugin with the longest key", async () => {
  const value = { type: "string" };
  const plugins = new Map([
    ["@kite/a", manifestWith("a", { someName: value })],
    ["@kite/b", manifestWith("a-", { other: value, last: value })],
  ]);
  const environment = {
    APP__PLUGINS_X: "x",
    APP__A__SOME_NAMES: "marked",
    APP__A___LAST: "x",
    APP__A___LASTS: "x",
    APP__A___OTTER: "",
    APP__A___ELSE: "x",
  };
  const { outcome } = await read({ environment, plugins });
  const problem = (name: string, of: string[], fix: string) => ({
    code: "settings.unknown",
    plugins: of,
    message: `No setting of this app has the variable "${name}".`,
    where: [`environment: ${name}`],
    fix,
  });
  assert.deepEqual(outcome, {
    ok: false,
    problems: [
      problem("APP__A__SOME_NAMES", ["@kite/a"], 'write "APP__A__SOME_NAME", or take it out.'),
      problem("APP__A___ELSE", ["@kite/b"], "take it out."),
      problem("APP__A___LASTS", ["@kite/b"], "take it out."), // The close one is given already.
      problem("APP__A___OTTER", ["@kite/b"], 'write "APP__A___OTHER", or take it out.'),
      problem("APP__PLUGINS_X", [], "take it out."),
    ],
  });
});

test("S-012.2 a variable for __proto__ is unknown like any other, and changes no other object", async () => {
  const before = Reflect.ownKeys(Object.prototype);
  const { outcome } = await read({ environment: { APP__MAIL_A____PROTO__: '{ "port": 1 }' } });
  assert.deepEqual(outcome, {
    ok: false,
    problems: [
      {
        code: "settings.unknown",
        plugins: ["@kite/mail"],
        message: 'No setting of this app has the variable "APP__MAIL_A____PROTO__".',
        where: ["environment: APP__MAIL_A____PROTO__"],
        fix: "take it out.",
      },
    ],
  });
  assert.deepEqual(Reflect.ownKeys(Object.prototype), before);
  assert.equal(Reflect.get({}, "port"), undefined);
});

test("RFC 10 rules 24 and 25: how the text of a variable is read", async () => {
  const cases: [setting: string, name: string, right: [string, unknown][], wrong: string[]][] = [
    [
      "host",
      "HOST",
      [
        [" a\n", " a\n"],
        ["5", "5"],
      ],
      ["", "env:A", "file:/a"],
    ],
    [
      "port",
      "PORT",
      [
        ["25", 25],
        ["1", 1],
      ],
      ["", " 5", "5\n", "5 ", "+5", "05", "2.0", "1e2", "0", "0x10", "a"],
    ],
    [
      "rate",
      "RATE",
      [
        ["2.0", 2],
        ["-0.5", -0.5],
        ["1e2", 100],
      ],
      ["", "1e999", ".5", "5.", "05", "NaN", " 1", "1\n"],
    ],
    [
      "isOpen",
      "IS_OPEN",
      [
        ["true", true],
        ["false", false],
      ],
      ["", "TRUE", "1", "true "],
    ],
    [
      "hosts",
      "HOSTS",
      [
        ['["a", "b"]', ["a", "b"]],
        ["[]", []],
      ],
      ["", "a,b", '["a"', "{}", "null", '"a"'],
    ],
  ];
  for (const [setting, name, right, wrong] of cases) {
    for (const [text, value] of right) {
      const values = await valuesOf({ environment: { [`APP__MAIL_A__${name}`]: text } });
      assert.deepEqual((values as Record<string, unknown>)[setting], { value }, `${name}=${text}`);
    }
    for (const text of wrong) {
      const found = await placesOf({ environment: { [`APP__MAIL_A__${name}`]: text } });
      assert.deepEqual(found, [`settings.invalid_value environment: APP__MAIL_A__${name}`], `${name}=${text}`);
    }
  }
  assert.deepEqual(await placesOf({ environment: { APP__MAIL_A__HOSTS: '["a",5]' } }), [
    "settings.invalid_value environment: APP__MAIL_A__HOSTS[1]",
  ]);
});

test("RFC 10 rules 24 and 25: a variable that cannot be read is told how to write it", async () => {
  for (const [name, text, fix] of [
    ["PORT", "", "write a whole number from 1 to 65535, and not nothing."],
    ["PORT", " 5", "write a whole number from 1 to 65535."],
    ["HOSTS", "a,b", 'write a list of at most 20 entries, written as JSON, such as ["a", "b"].'],
  ] as const) {
    const { outcome } = await read({ environment: { [`APP__MAIL_A__${name}`]: text } });
    assert.deepEqual(outcome.ok ? [] : outcome.problems.map((problem) => problem.fix), [fix]);
  }
});
