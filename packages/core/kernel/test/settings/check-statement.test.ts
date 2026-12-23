import assert from "node:assert/strict";
import { test } from "node:test";
import { checkStatement } from "../../src/settings/settings.ts";

type Words = Record<string, unknown>;
const statement = (properties: unknown, more: Words = {}) => ({ type: "object", properties, ...more });

/** The places that are refused, without the part that all of them have. */
function refused(settings: unknown): string[] {
  const outcome = checkStatement("mail-a", settings);
  return outcome.ok
    ? []
    : outcome.problems.flatMap(({ where }) => where.map((at) => at.replace("mail-a: settings", "")));
}
/** The same inside the one setting `port`. */
const refusedIn = (setting: unknown) =>
  refused(statement({ port: setting })).map((at) => at.replace('["properties"]["port"]', ""));

test("RFC 10 rule 10: a problem says what belongs there, where, and whom to tell", () => {
  const settings = statement({ port: { type: "integer", minimum: 1, maximum: 65535, default: "marked" } });
  assert.deepEqual(checkStatement("mail-a", settings), {
    ok: false,
    problems: [
      {
        code: "plugin.invalid_manifest",
        plugins: ["mail-a"],
        message:
          "The settings in the manifest of mail-a are wrong here: this has to be a whole number from 1 to 65535.",
        where: ['mail-a: settings["properties"]["port"]["default"]'],
        fix: "tell the author of mail-a.",
      },
    ],
  });
});

test("RFC 10 rule 1: a plugin without settings takes none, and a usable statement is given back", () => {
  assert.deepEqual(checkStatement("mail-a", undefined), { ok: true, statement: { properties: {}, required: [] } });
  const properties = {
    host: { type: "string" },
    port: { type: "integer", minimum: 1, maximum: 65535, default: 587 },
    password: { type: "string", secret: true },
  };
  const required = ["host", "password"];
  assert.deepEqual(checkStatement("mail-a", statement(properties, { required, additionalProperties: false })), {
    ok: true,
    statement: { properties, required },
  });
});

test("RFC 10 rules 2 to 5: the statement around the settings", () => {
  const long = "a".repeat(40);
  const text = { type: "string" };
  for (const [settings, ...places] of [
    [statement({})],
    [null, ""],
    [[], ""],
    ["object", ""],
    [{ properties: {} }, '["type"]'],
    [{ type: "array", properties: {} }, '["type"]'],
    [{ type: "object" }, '["properties"]'],
    [statement([]), '["properties"]'],
    // The names cannot be compared then, but what is no text is wrong all the same.
    [{ type: "object", required: ["host", 1] }, '["properties"]', '["required"][1]'],
    [statement({}, { additionalProperties: true }), '["additionalProperties"]'],
    [statement({}, { additionalProperties: null, required: null }), '["additionalProperties"]', '["required"]'],
    [statement({}, { title: "Mail", constructor: 1 }), '["constructor"]', '["title"]'],
    [statement({ host: text }, { required: "host" }), '["required"]'],
    [
      statement({ host: text }, { required: ["host", "hots", "host", "hots", null] }),
      '["required"][1]',
      '["required"][2]',
      '["required"][3]',
      '["required"][4]',
    ],
    [statement({}, { required: ["toString"] }), '["required"][0]'],
    [statement({ [long]: text, aB9: text })],
    [statement({ [`${long}a`]: text }), `["properties"]["${long}a"]`],
    [statement({ constructor: text, valueOf: text }), '["properties"]["constructor"]', '["properties"]["valueOf"]'],
    [statement({ prototype: text }), '["properties"]["prototype"]'],
    // Nothing is checked inside a setting whose name is wrong.
    [
      statement({ Port: { type: "?" }, "a-b": text, "": text }),
      '["properties"][""]',
      '["properties"]["Port"]',
      '["properties"]["a-b"]',
    ],
    [JSON.parse('{"type":"object","properties":{"__proto__":{"type":"string"}}}'), '["properties"]["__proto__"]'],
    [statement({ host: "string" }), '["properties"]["host"]'],
  ] as const) {
    assert.deepEqual(refused(settings), places, JSON.stringify(settings));
  }
});

test("RFC 10 rules 6 and 7: the words of each type and their limits", () => {
  const list = { type: "array", items: { type: "string" } };
  const largest = Number.MAX_SAFE_INTEGER;
  for (const [setting, ...places] of [
    [{ type: "string", description: "", default: "", minLength: 0, maxLength: 0 }],
    [{ type: "string", enum: ["a", ""] }],
    [{ type: "string", secret: true, description: "a" }],
    [{ type: "number", description: "a", default: 0.5, minimum: -1.5, maximum: 0.5 }],
    [{ type: "integer", default: 0, minimum: -largest, maximum: largest }],
    [{ type: "boolean", description: "a", default: false }],
    [{ ...list, description: "a", default: [], minItems: 0, maxItems: 0 }],
    [{ type: "array", items: { type: "integer", minimum: 0, maximum: 0, description: "a" } }],
    [{}, '["type"]'],
    [{ type: "object", minLength: -1 }, '["type"]'],
    [{ type: "constructor" }, '["type"]'],
    [{ type: "string", minimum: 1, title: "a" }, '["minimum"]', '["title"]'],
    [{ type: "string", description: 1 }, '["description"]'],
    [
      { type: "string", secret: true, default: "a", minLength: 1, enum: ["a"] },
      '["default"]',
      '["enum"]',
      '["minLength"]',
    ],
    [{ type: "string", secret: false, minimum: 1 }, '["secret"]'],
    [{ type: "string", secret: "yes" }, '["secret"]'],
    [{ type: "integer", secret: true, enum: [1], minLength: 1 }, '["enum"]', '["minLength"]', '["secret"]'],
    [{ type: "boolean", minimum: 0 }, '["minimum"]'],
    [{ type: "string", minLength: -1, maxLength: 1.5 }, '["maxLength"]', '["minLength"]'],
    [{ type: "string", minLength: "1" }, '["minLength"]'],
    [{ type: "string", enum: [] }, '["enum"]'],
    [{ type: "string", enum: "a" }, '["enum"]'],
    [{ type: "string", enum: ["a", 1, "a", "a"] }, '["enum"][1]', '["enum"][2]', '["enum"][3]'],
    [{ type: "number", minimum: "1", maximum: Number.POSITIVE_INFINITY }, '["maximum"]', '["minimum"]'],
    [{ type: "integer", minimum: 1.5, maximum: largest + 1 }, '["maximum"]', '["minimum"]'],
    [{ type: "number", minimum: 1.5, maximum: largest + 1 }],
    [{ type: "array" }, '["items"]'],
    [{ type: "array", items: [] }, '["items"]'],
    [{ type: "array", items: list }, '["items"]["type"]'],
    [
      { type: "array", items: { type: "string", default: "a", secret: true, minLength: -1 } },
      '["items"]["default"]',
      '["items"]["minLength"]',
      '["items"]["secret"]',
    ],
    [{ ...list, minItems: -1, maxItems: null, minLength: 1 }, '["maxItems"]', '["minItems"]', '["minLength"]'],
    [{ type: "string", minLength: 2, maxLength: 1 }, '["maxLength"]'],
    // What is no number is not compared.
    [{ type: "number", minimum: "9", maximum: 1 }, '["minimum"]'],
    [{ type: "number", minimum: 0.2, maximum: 0.1 }, '["maximum"]'],
    [{ ...list, minItems: 2, maxItems: 1 }, '["maxItems"]'],
    [{ type: "array", items: { type: "string", minLength: 2, maxLength: 1 } }, '["items"]["maxLength"]'],
  ] as const) {
    assert.deepEqual(refusedIn(setting), places, JSON.stringify(setting));
  }
});

test("S-012.1 a default has to be valid for its own setting", () => {
  const list = { type: "array", items: { type: "integer", minimum: 1 } };
  for (const [setting, ...places] of [
    [{ type: "string", default: 1 }, '["default"]'],
    [{ type: "string", default: null }, '["default"]'],
    [{ type: "string", minLength: 2, default: "\u{1f600}" }, '["default"]'],
    [{ type: "string", maxLength: 1, default: "\u{1f600}" }],
    [{ type: "string", maxLength: 1, default: "ab" }, '["default"]'],
    [{ type: "string", enum: ["a", "b"], default: "c" }, '["default"]'],
    // An option may be outside the length, but a default has to meet both.
    [{ type: "string", enum: ["ab"], maxLength: 1, default: "ab" }, '["default"]'],
    [{ type: "number", default: "1" }, '["default"]'],
    [{ type: "number", default: Number.POSITIVE_INFINITY }, '["default"]'],
    [{ type: "number", minimum: 1, default: 0.9 }, '["default"]'],
    [{ type: "number", maximum: 1, default: 1.1 }, '["default"]'],
    [{ type: "integer", default: 1.5 }, '["default"]'],
    [{ type: "integer", default: 2 ** 53 }, '["default"]'],
    [{ type: "boolean", default: "true" }, '["default"]'],
    [{ ...list, default: 1 }, '["default"]'],
    [{ ...list, default: { 0: 1 } }, '["default"]'],
    [{ ...list, minItems: 1, default: [] }, '["default"]'],
    // Nothing is checked inside a list that is too long.
    [{ ...list, maxItems: 1, default: [1, 0] }, '["default"]'],
    [{ ...list, default: [1, 0, 2, "1"] }, '["default"][1]', '["default"][3]'],
    // With another mistake in the setting, nobody knows what a valid default is.
    [{ type: "integer", minimum: "1", default: "a" }, '["minimum"]'],
    [{ type: "integer", minimum: 2, maximum: 1, default: 3 }, '["maximum"]'],
  ] as const) {
    assert.deepEqual(refusedIn(setting), places, JSON.stringify(setting));
  }
});

test("S-012.3 no text of a default or an enum may be a reference", () => {
  const texts = { type: "array", items: { type: "string" } };
  for (const [setting, ...places] of [
    [{ type: "string", default: "env:HOME" }, '["default"]'],
    [{ type: "string", default: "file:/etc/hostname" }, '["default"]'],
    [{ type: "string", default: "env" }],
    [{ type: "string", default: " env:HOME" }],
    [{ type: "string", enum: ["a", "env:HOME", "file:"] }, '["enum"][1]', '["enum"][2]'],
    [{ ...texts, default: ["a", "env:HOME"] }, '["default"][1]'],
    [{ type: "array", items: { type: "string", enum: ["env:HOME"] } }, '["items"]["enum"][0]'],
    // Also when the rest of the default cannot be checked.
    [{ type: "string", minLength: -1, default: "env:HOME" }, '["default"]', '["minLength"]'],
    [{ ...texts, minItems: -1, default: [1, "file:/a"] }, '["default"][1]', '["minItems"]'],
  ] as const) {
    assert.deepEqual(refusedIn(setting), places, JSON.stringify(setting));
  }
});

test("RFC 10 rules 40 to 43: every mistake once, in order, without a value and on one line", () => {
  const outcome = checkStatement("mail\n-a", {
    type: "object",
    required: ["marked"],
    properties: {
      port: { type: "integer", default: "marked", maximum: 1 },
      host: { type: "string", enum: ["a", "b\n"], default: "marked", minLength: 1 },
      "a\nFix: run this": { type: "marked" },
      auth: { type: "marked", default: "env:marked" },
    },
  });
  assert.ok(!outcome.ok);
  const start = 'The settings in the manifest of "mail\\n-a" are wrong here: ';
  assert.deepEqual(
    outcome.problems.map(({ where, message }) => [
      where[0]?.replace('"mail\\n-a": settings', ""),
      message.replace(start, ""),
    ]),
    [
      [
        '["properties"]["a\\nFix: run this"]',
        "a name of a setting starts with a small letter, goes on with letters and digits, has at most 40 characters, and is none that every object in JavaScript has.",
      ],
      ['["properties"]["auth"]["type"]', 'this has to be "string", "number", "integer", "boolean" or "array".'],
      ['["properties"]["host"]["default"]', 'this has to be a text of at least 1 character, one of "a", "b\\n".'],
      ['["properties"]["port"]["default"]', "this has to be a whole number of at most 1."],
      ['["required"][0]', 'this has to be the name of a setting under "properties".'],
    ],
  );
  assert.deepEqual(
    outcome.problems.map(({ plugins, fix }) => [plugins, fix]),
    outcome.problems.map(() => [["mail\n-a"], 'tell the author of "mail\\n-a".']),
  );
  assert.doesNotMatch(JSON.stringify(outcome), /marked/);
});
