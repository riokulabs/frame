import assert from "node:assert/strict";
import { test } from "node:test";
import { manifestWith, placesOf, read, valuesOf } from "../support/settings-app.ts";

const inConfig = (steps: string) => `app.config.json: settings${steps}`;
const mail = (name: string) => `["mail-a"]["${name}"]`;

test("RFC 10 rule 26: a wrong value is answered with what is allowed", async () => {
  const problem = (steps: string, message: string, fix: string) => ({
    code: "settings.invalid_value",
    plugins: ["@kite/mail"],
    message,
    where: [inConfig(`["mail-a"]${steps}`)],
    fix,
  });
  const values = { port: "marked", hosts: ["a", 5, "env:MARKED"], host: "file:/marked", password: "marked" };
  const { outcome } = await read({ config: { "mail-a": values } });
  assert.deepEqual(outcome, {
    ok: false,
    problems: [
      problem(
        '["host"]',
        '"host" of mail-a starts with "env:" or "file:", but it is no secret.',
        "write the value itself.",
      ),
      problem(
        '["hosts"][1]',
        '"hosts" of mail-a has an entry that does not fit.',
        'write a text that does not start with "env:" or "file:".',
      ),
      problem(
        '["hosts"][2]',
        '"hosts" of mail-a has an entry that starts with "env:" or "file:", but it is no secret.',
        "write the value itself.",
      ),
      problem(
        '["password"]',
        '"password" of mail-a is a secret, and what stands here does not say where to find it.',
        'write "env:" and the name of a variable, or "file:" and a full path.',
      ),
      problem('["port"]', '"port" of mail-a does not fit.', "write a whole number from 1 to 65535."),
    ],
  });
});

test("S-012.3 a secret is only a reference, in each of the three places", async () => {
  const right = ["env:SMTP_PASSWORD", "env:_a1", "file:/run/secrets/a b"];
  const wrong = ["hunter2", "env:", "env:1A", "env:A-B", "env:A\n", "ENV:A", "file:", "file:a", "file:./a", " env:A"];
  for (const [text, code] of [
    ...right.map((text) => [text, undefined] as const),
    ...[...wrong, 5, null, ["env:A"]].map((text) => [text, "settings.invalid_value"] as const),
  ]) {
    const part = { "mail-a": { password: text } };
    for (const [places, where] of [
      [{ config: part }, inConfig(mail("password"))],
      [{ file: JSON.stringify(part) }, `FILE: ${mail("password")}`],
      ...(typeof text === "string"
        ? [[{ environment: { APP__MAIL_A__PASSWORD: text } }, "environment: APP__MAIL_A__PASSWORD"] as const]
        : []),
    ] as const) {
      assert.deepEqual(await placesOf(places), code === undefined ? [] : [`${code} ${where}`], JSON.stringify(text));
    }
  }
  const where = "environment: APP__MAIL_A__PASSWORD";
  const both = { config: { "mail-a": { password: "env:A" } }, environment: { APP__MAIL_A__PASSWORD: "env:B" } };
  assert.deepEqual(await valuesOf(both), { port: { value: 587 }, password: { reference: "env:B", where } });
});

test("RFC 10 rule 26: the part of a plugin has to be an object", async () => {
  for (const part of [5, null, ["a"], "marked"]) {
    const { outcome } = await read({ config: { "mail-a": part } });
    assert.deepEqual(outcome, {
      ok: false,
      problems: [
        {
          code: "settings.invalid_value",
          plugins: ["@kite/mail"],
          message: "The settings of mail-a are not in an object.",
          where: [inConfig('["mail-a"]')],
          fix: 'write an object with the names of its settings, such as { "port": 587 }.',
        },
      ],
    });
  }
});

test("a long list of wrong entries does not repeat all options for each", async () => {
  const options = Array.from({ length: 2000 }, (_, index) => `option-${index}`);
  const plugins = new Map([
    ["a", manifestWith("a", { list: { type: "array", items: { type: "string", enum: options } } })],
  ]);
  const { outcome } = await read({ plugins, config: { a: { list: options.map(() => "x") } } });
  assert.ok(!outcome.ok);
  assert.equal(outcome.problems.length, 2000);
  assert.ok(JSON.stringify(outcome).length < 2_000_000);
  assert.match(outcome.problems[0]?.fix ?? "", /"option-19" and 1980 more\.$/);
});
