// The status of each code (RFC 36 rules 33 and 35, RFC 37 rule 4).
import assert from "node:assert/strict";
import { test } from "node:test";
import { statusOf } from "../../src/answer/answer.ts";

/** Every code that a caller can get. An RFC that adds one adds it here. */
const forCallers: Readonly<Record<number, readonly string[]>> = {
  400: ["request.invalid"],
  401: [
    ...["auth.required", "auth.failed", "auth.sign_in_needed", "auth.step_up_required", "auth.token_ended"],
    "auth.principal_inactive",
  ],
  403: [
    ...["auth.cross_site", "auth.missing_scope", "approval.not_available"],
    ...["access.denied", "access.field_denied", "access.field_not_readable", "access.restricted", "access.not_held"],
    ...["access.last_owner", "access.own_roles", "access.person_only", "access.role_not_allowed"],
    ...["workspace.suspended", "workspace.read_only", "workspace.being_deleted"],
  ],
  404: ["workspace.not_found", "data.not_found", "action.unknown", "request.unknown_address"],
  405: ["request.wrong_method"],
  408: ["request.too_slow"],
  409: [
    ...["request.in_progress", "request.replay_unavailable", "action.refused", "action.forbidden"],
    ...["state.not_allowed", "settings.not_set_up"],
    ...["data.conflict", "data.in_use", "data.locked", "data.append_only", "data.too_many_links", "allocation.taken"],
    ...["data.too_many_records", "data.index_building", "migration.unknown_state", "migration.release_too_old"],
  ],
  412: ["data.version_conflict"],
  413: ["request.too_large"],
  422: [
    ...["request.key_reused", "input.invalid", "money.currency_mismatch", "decimal.rounding_needed"],
    ...["data.query_too_large", "data.query_too_slow", "data.page_mark_invalid"],
  ],
  428: ["data.version_required"],
  429: ["limit.exceeded"],
  500: ["action.failed", "action.hook_failed", "action.undeclared", "action.too_deep", "system.unexpected"],
  503: [
    ...["action.too_slow", "workspace.unavailable", "system.busy", "system.outcome_unknown"],
    ...["database.unavailable", "database.busy", "database.too_slow", "database.conflict", "database.lost"],
  ],
};
const all = Object.values(forCallers).flat();

test("RFC 36 rule 35: each code that a caller can get has its status, and is passed on", () => {
  for (const [status, codes] of Object.entries(forCallers)) {
    for (const code of codes) {
      const given = statusOf(code);
      assert.deepEqual([given.code, given.status], [code, Number(status)], code);
    }
  }
});

test("RFC 30 rule 8: what is the fault of the app has 500 or above, and nothing else has", () => {
  const ours = [
    ...["action.failed", "action.hook_failed", "action.undeclared", "action.too_deep", "action.too_slow"],
    ...["system.busy", "system.unexpected", "workspace.unavailable", "system.outcome_unknown"],
    ...all.filter((code) => code.startsWith("database.")),
  ];
  assert.deepEqual(all.filter((code) => statusOf(code).status >= 500).sort(), ours.sort());
});

test("RFC 36 rule 35: a new code of a known area has the status of its area", () => {
  const areas = {
    ...{ auth: 401, access: 403, workspace: 403, approval: 403, request: 400, input: 422, money: 422, decimal: 422 },
    ...{ action: 409, state: 409, data: 409, limit: 429, system: 503, database: 503 },
  };
  for (const [area, status] of Object.entries(areas)) {
    assert.deepEqual(
      [statusOf(`${area}.new_one`).code, statusOf(`${area}.new_one`).status],
      [`${area}.new_one`, status],
    );
  }
});

test("RFC 36 rule 35: a code of no line, and what is no code, becomes system.unexpected without a trace", () => {
  const unknown = [
    ...[
      "migration.unknown_form",
      "plugin.load_failed",
      "schema.invalid_json",
      "server.cannot_listen",
      "settings.missing",
      "settings.unknown",
    ],
    ...["", ".", "auth", "auth.", "auth.a.b", "authx.y", "xauth.y", "AUTH.expired", "auth.Expired", " auth.expired"],
    ...["auth.expired\n", "auth.\nSet-Cookie: a", "constructor", "__proto__", "toString.call"],
  ];
  for (const code of unknown) {
    assert.deepEqual(statusOf(code), statusOf("system.unexpected"), JSON.stringify(code));
  }
  assert.deepEqual([statusOf("").code, statusOf("").status, statusOf("").retry], ["system.unexpected", 500, false]);
});

test("RFC 36 rule 33: the same request can work later for exactly five codes", () => {
  // For `system.outcome_unknown` it depends on the actions of the request, so this table does not say it.
  assert.deepEqual(all.filter((code) => statusOf(code).retry).sort(), [
    ...["limit.exceeded", "request.in_progress", "request.too_slow", "system.busy", "workspace.unavailable"],
  ]);
});

test("RFC 36 rule 33: each code that http gives itself has a sentence of its own, and every other code has one too", () => {
  const ofHttp = [
    ...["request.invalid", "request.unknown_address", "request.wrong_method", "request.too_large", "request.too_slow"],
    ...["auth.cross_site", "auth.required", "workspace.not_found", "workspace.unavailable", "access.denied"],
    ...["system.busy", "system.outcome_unknown", "system.unexpected"],
  ];
  const titles = ofHttp.map((code) => statusOf(code).title);
  const { title: other } = statusOf("data.in_use");
  assert.equal(new Set([...titles, other]).size, ofHttp.length + 1);
  for (const title of [...titles, other]) {
    assert.match(title, /^[A-Z][a-z ,]+(?:\. [A-Z][a-z ,]+)*\.$/); // So it has no code, no name in quotes and no number.
  }
  for (const code of ["auth.new_one", "database.lost", "limit.exceeded"]) {
    assert.equal(statusOf(code).title, other, code);
  }
});
