// The hooks that a plugin names in its manifest and those in its code (RFC 23 rule 19).
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkKeys } from "../../src/load/check-keys.ts";
import { comparePlugin } from "../../src/load/compare-plugin.ts";
import { contributionsOf } from "../../src/load/contributions.ts";

const base = { key: "mail", module: "./index.js" };
const check = (hooks: unknown) => checkKeys([{ name: "mail", manifest: { format: 1, ...base, hooks } }]);
const compare = (inCode: unknown, inManifest?: unknown) =>
  comparePlugin(
    {
      name: "mail",
      code: { key: "mail", contributes: inCode },
      brought: contributionsOf("mail", { contributes: inCode }),
      manifest: { format: 1, ...base, hooks: inManifest },
    },
    () => false,
  );
const ask = { id: "mail.ask", on: "ticket.close", at: "inside" };
/** With its mark, which the manifest does not have. */
const ofCode = (hook: object) => ({ kind: "hook", ...hook, run() {} });
const watch = { id: "mail.watch", on: "ticket.status", at: "change", writes: ["mail.letter", "ticket.notes"] };

test("RFC 23 rule 19: hooks in the manifest are a list of objects with what a review has to see", () => {
  for (const good of [undefined, [], [ask, watch], [{ ...ask, writes: [], calls: ["a.b"], emits: ["a.b"] }]]) {
    assert.deepEqual(check(good), []);
  }
  const fix =
    'tell the author of mail: "hooks" is a list with an object for each hook, none twice. It has the texts "id" and ' +
    '"on", "at" with "before", "inside" or "change", and the lists "writes", "calls" and "emits" if the code has them.';
  assert.deepEqual(check({ ask }).length, 1);
  assert.deepEqual(check("mail.ask"), [
    {
      ...{ code: "plugin.invalid_manifest", plugins: ["mail"], where: ["mail: hooks"], fix },
      message: 'The manifest of mail has the hooks "mail.ask", which are no list.',
    },
  ]);
  const refused = check([
    ...["mail.ask", { on: "ticket.close", at: "after" }, ask, ask],
    ...[
      { ...ask, id: 5, writes: "ticket", calls: [5] },
      { ...watch, optional: true },
    ],
  ]);
  assert.deepEqual(
    refused.map(({ message, where }) => [...where, message.replace("The manifest of mail ", "")]),
    [
      ["mail: hooks[0]", 'has the hook "mail.ask", which is no object.'],
      ["mail: hooks[1].id", 'has a hook without "id".'],
      ["mail: hooks[1].at", 'has a hook whose "at" is "after".'],
      ["mail: hooks[3].id", "names the hook mail.ask more than once."],
      ["mail: hooks[4].id", 'has a hook whose "id" is 5.'],
      ["mail: hooks[4].writes", 'has a hook whose "writes" is "ticket".'],
      ["mail: hooks[4].calls", 'has a hook whose "calls" is [5].'],
      ["mail: hooks[5]", 'has a hook with "optional", which the manifest does not name.'],
    ],
  );
});

test("RFC 23 rule 19: the code and the manifest say the same of each hook, in any order", () => {
  const inCode = [
    { ...ofCode(watch), writes: ["ticket.notes", "mail.letter"], calls: [], after: ["app.a"] },
    ofCode(ask),
  ];
  assert.deepEqual(compare(inCode, [ask, watch]), []);
  assert.deepEqual(compare([], undefined), []);
  assert.deepEqual(compare(undefined, []), []);
  const ifYours = (what: string) => `if the plugin is yours, ${what}. Otherwise tell its author.`;
  assert.deepEqual(
    compare([ofCode(ask)], [watch]).map(({ code, message, where, fix }) => [code, message, ...where, fix]),
    [
      [
        ...["plugin.manifest_mismatch", "The code of mail has the hook mail.ask, and its manifest does not name it."],
        'mail: hooks["mail.ask"]',
        ifYours('add "mail.ask" to "hooks" in plugin.manifest.json, or take it out of its code'),
      ],
      [
        ...[
          "plugin.manifest_mismatch",
          "The manifest of mail names the hook mail.watch, and its code does not have it.",
        ],
        'mail: hooks["mail.watch"]',
        ifYours('take "mail.watch" out of "hooks" in plugin.manifest.json, or add the hook to its code'),
      ],
    ],
  );
  const changed = { ...ask, on: "ticket.reply", at: "before", writes: ["ticket"], emits: ["mail.letter.sent"] };
  assert.deepEqual(
    compare([ofCode(changed)], [{ ...ask, writes: ["mail.letter", "ticket"], calls: ["ticket.close"] }]).map(
      ({ message, where: [where] }) => [where, message.replace(/ at hooks\[.*, and/, ", and")],
    ),
    [
      ['mail: hooks["mail.ask"].on', "The code of mail has ticket.reply, and its manifest has ticket.close."],
      ['mail: hooks["mail.ask"].at', "The code of mail has before, and its manifest has inside."],
      ['mail: hooks["mail.ask"].writes', "The code of mail has ticket, and its manifest has mail.letter, ticket."],
      ['mail: hooks["mail.ask"].calls', "The code of mail has nothing, and its manifest has ticket.close."],
      ['mail: hooks["mail.ask"].emits', "The code of mail has mail.letter.sent, and its manifest has nothing."],
    ],
  );
});

test("RFC 23 rule 19: no getter of a hook runs, and what it hides is a difference", () => {
  let runs = 0;
  const get = () => {
    runs += 1;
    return "ticket.close";
  };
  const hidden = Object.defineProperty({ kind: "hook", id: "mail.ask", at: "inside" }, "on", { enumerable: true, get });
  const nameless = Object.defineProperty({ kind: "hook" }, "id", { enumerable: true, get });
  assert.deepEqual(
    compare([hidden, nameless], [ask]).map(({ where }) => where),
    [['mail: hooks["mail.ask"].on']],
  );
  assert.equal(runs, 0);
});

test("(S) a hook is compared by the ID under which it runs, also if it hides another name", () => {
  const two = Object.defineProperty(ofCode({ ...ask, id: "mail.other" }), "name", { value: "mail.ask" });
  assert.deepEqual(
    compare([two], [ask]).map(({ where }) => where),
    [['mail: hooks["mail.ask"]'], ['mail: hooks["mail.other"]']],
  );
});
