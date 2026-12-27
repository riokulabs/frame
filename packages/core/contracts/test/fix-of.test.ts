import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fixOf } from "@unpublished/contracts";

/** Their message says all that there is to say. */
const withoutFix = ["access.restricted", "action.forbidden", "action.refused"];
/** What developers and operators read, in a list of problems, the log or the database. No caller gets one. */
const forNoCaller = [
  ...["access.cannot_create", "access.invalid_rule", "access.needs_yes", "access.wide_child"],
  ...["action.duplicate_name", "action.forbidden_call", "action.forbidden_write", "action.invalid_definition"],
  ...["action.invalid_event", "action.invalid_hook", "action.reserved_name", "action.unknown_call"],
  ...[
    "action.hook_skipped",
    "action.unknown_collection",
    "action.unknown_write",
    "action.write_not_allowed",
    "action.wrong_owner",
  ],
  ...["database.busy", "database.conflict", "database.outcome_unknown", "database.unavailable"],
  ...["database.reference", "database.too_slow", "database.unique"],
  ...["request.answered", "request.body_used", "workspace.mismatch"],
  ...["settings.file_not_loaded", "settings.invalid_value", "settings.missing", "settings.secret_missing"],
  ...["settings.unknown"],
];

/** Every code that stands as a text in the code of the packages that answer a caller, or that their types name. */
function codesInUse(): string[] {
  const core = join(import.meta.dirname, "../..");
  const areas =
    "access|action|approval|auth|data|database|decimal|input|limit|money|request|settings|state|system|workspace";
  const code = new RegExp(`"((?:${areas})\\.[a-z]+(?:_[a-z]+)*)"`, "g");
  const files = globSync("{access,actions,conditions,contracts,data,http}/src/**/*.ts", { cwd: core });
  const texts = files
    .filter((file) => !file.endsWith("fix-of.ts"))
    .map((file) => readFileSync(join(core, file), "utf8"));
  return [...new Set(texts.flatMap((text) => [...text.matchAll(code)].flatMap(([, found]) => found ?? [])))];
}

test("RFC 23 rule 55: each code that a caller can get has its sentence, or stands on the list of those without", () => {
  const known = [...withoutFix, ...forNoCaller];
  const codes = codesInUse();
  assert.ok(codes.length > 50, `Only ${codes.length} codes were found.`);
  assert.deepEqual(
    codes.filter((code) => (fixOf(code) === undefined) !== known.includes(code)),
    [],
  );
  assert.deepEqual(
    known.filter((code) => !codes.includes(code)),
    [],
  );
});

test("RFC 23 rule 55: none for `action.refused`, a code of a plugin, and what is no code", () => {
  for (const code of ["action.refused", "csat.already_asked", "", "constructor", "action."]) {
    assert.equal(fixOf(code), undefined, code);
  }
});

test("RFC 23 rule 55: a mistake of the code or the server is found by `request`", () => {
  for (const code of [
    "action.failed",
    "action.hook_failed",
    "action.too_deep",
    "action.undeclared",
    "system.unexpected",
  ]) {
    assert.match(fixOf(code) ?? "", /^Give the number in `request` to whoever runs the app\./, code);
  }
});

test("without a repeat key, nobody is told to simply try again when the outcome is unknown", () => {
  assert.equal(
    fixOf("system.outcome_unknown"),
    "If it had a repeat key, send it again with the same one. Without one, look first whether it was saved: a second time could save it twice.",
  );
});
