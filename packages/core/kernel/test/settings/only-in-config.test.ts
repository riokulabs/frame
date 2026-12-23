// A setting that only the configuration of the app may give (RFC 10 rule 52).
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkStatement } from "../../src/settings/settings.ts";
import { manifestWith, read, valuesOf } from "../support/settings-app.ts";

const off = { type: "array", items: { type: "string" }, default: [], onlyInConfig: true };
const plugins = new Map([["@kite/rest", manifestWith("rest", { off, title: { type: "string" } })]]);
const misplaced = (where: string) => ({
  code: "settings.invalid_value",
  plugins: ["@kite/rest"],
  message: '"off" of rest is the same on every computer, so it cannot stand here.',
  where: [where],
  fix: 'take it out, and write it in app.config.json: settings["rest"]["off"].',
});

test("RFC 10 rule 52: the value comes from the configuration, or is the default", async () => {
  const config = { rest: { off: ["ticket.create"] } };
  // The other setting still comes from every place.
  const environment = { APP__REST__TITLE: "a" };
  assert.deepEqual(await valuesOf({ plugins, config, environment }, "@kite/rest"), {
    off: { value: ["ticket.create"] },
    title: { value: "a" },
  });
  assert.deepEqual(await valuesOf({ plugins, file: '{"rest":{"title":"b"}}' }, "@kite/rest"), {
    off: { value: [] },
    title: { value: "b" },
  });
});

test("RFC 10 rule 52: another place is refused whatever stands there, and the value is not shown", async () => {
  const config = { rest: { off: ["ticket.create"] } };
  for (const value of [["ticket.create"], [], ["marked"], "marked", 5]) {
    const environment = { APP__REST__OFF: JSON.stringify(value) };
    const file = JSON.stringify({ rest: { off: value } });
    const { outcome, path } = await read({ plugins, config, environment, file });
    assert.deepEqual(outcome, {
      ok: false,
      problems: [misplaced(`${path}: ["rest"]["off"]`), misplaced("environment: APP__REST__OFF")],
    });
    // Without a value in the configuration, the default does not take the place of the refused one.
    for (const beside of [config, {}, undefined]) {
      const alone = await read({ plugins, environment, config: beside });
      assert.deepEqual(alone.outcome, { ok: false, problems: [misplaced("environment: APP__REST__OFF")] });
    }
    const inFile = await read({ plugins, file });
    assert.deepEqual(inFile.outcome, { ok: false, problems: [misplaced(`${inFile.path}: ["rest"]["off"]`)] });
  }
});

test("RFC 10 rules 24 and 52: an empty variable is refused like one with a value", async () => {
  const { outcome } = await read({ plugins, environment: { APP__REST__OFF: "" } });
  assert.deepEqual(outcome, { ok: false, problems: [misplaced("environment: APP__REST__OFF")] });
});

test("RFC 10 rule 52: when it is missing, nobody is sent to a variable that is refused", async () => {
  const { default: _, ...required } = off;
  const { outcome } = await read({
    plugins: new Map([["@kite/rest", manifestWith("rest", { off: required }, ["off"])]]),
  });
  assert.deepEqual(outcome.ok ? [] : outcome.problems, [
    {
      code: "settings.missing",
      plugins: ["@kite/rest"],
      message: 'rest needs the setting "off", and it has no value.',
      where: ['app.config.json: settings["rest"]["off"]'],
      fix: "write it there.",
    },
  ]);
});

test("RFC 10 rules 6 and 52: the word is true, and stands beside no secret and in no list", () => {
  const places = (setting: unknown) => {
    const outcome = checkStatement("rest", { type: "object", properties: { off: setting } });
    return outcome.ok ? [] : outcome.problems.flatMap(({ code, where }) => [code, ...where]);
  };
  const at = (steps: string) => ["plugin.invalid_manifest", `rest: settings["properties"]["off"]${steps}`];
  for (const type of ["string", "number", "integer", "boolean"]) {
    assert.deepEqual(places({ type, onlyInConfig: true }), [], type);
  }
  for (const wrong of [false, "true", 1, null]) {
    assert.deepEqual(places({ ...off, onlyInConfig: wrong }), at('["onlyInConfig"]'), String(wrong));
  }
  assert.deepEqual(places({ type: "string", secret: true, onlyInConfig: true }), at('["onlyInConfig"]'));
  const items = { type: "string", onlyInConfig: true };
  assert.deepEqual(places({ type: "array", items }), at('["items"]["onlyInConfig"]'));
});
