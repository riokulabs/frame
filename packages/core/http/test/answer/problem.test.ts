import assert from "node:assert/strict";
import { test } from "node:test";
import { type Failure, fixOf } from "@unpublished/contracts";
import { problemOf } from "../../src/answer/answer.ts";

const request = "0af7651916cd43dd8448eb211c80319c";
const forAll = {
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
  "content-type": "application/problem+json",
};

/** The body is read, so a test does not depend on the order in it. */
function problem(failure: Failure, everyActionHadKey?: boolean) {
  const { body, ...answer } = problemOf(failure, {
    request,
    ...(everyActionHadKey === undefined ? {} : { everyActionHadKey }),
  });
  const { fix, ...others } = JSON.parse(String(body));
  assert.equal(fix, fixOf(others.code));
  return { ...answer, fix, body: others };
}

test("RFC 36: the example, whole", () => {
  assert.deepEqual(problem({ code: "auth.required", message: "Sign in first." }), {
    status: 401,
    headers: { ...forAll, "www-authenticate": "Bearer" },
    fix: "Sign in, or send a token.",
    body: { title: "Sign in first.", status: 401, code: "auth.required", request, retry: false },
  });
});

test("RFC 37 rule 16: a conflict has the version of now and what changed since", () => {
  const current = { version: 9, changed: ["priority"] };
  const title = "The record changed after you read it";
  const { status, body } = problem({ code: "data.version_conflict", message: title, current });
  assert.equal(status, 412);
  assert.deepEqual(body, { title, status: 412, code: "data.version_conflict", current, request, retry: false });
});

test("RFC 36 rule 33: without a message, the title is that of the table", () => {
  const { body, headers } = problem({ code: "request.unknown_address" });
  const title = "There is nothing at this address.";
  assert.deepEqual(body, { title, status: 404, code: "request.unknown_address", request, retry: false });
  // An edge gives this one when it finds nothing.
  assert.equal(problem({ code: "data.not_found" }).body.title, "There is no such record.");
  assert.deepEqual(headers, forAll);
});

test("RFC 36 rule 33: shows what else is in a failure, and nothing that is not", () => {
  const failure = {
    code: "input.invalid",
    message: "No.",
    fields: ["title"],
    faults: [{ field: "title", expected: "a text" }],
    more: true as const,
    missing: [{ right: "ticket.update", fields: ["billingNotes"] }, { right: "ticket.close" }],
    hook: "csat.ask",
    action: "ticket.create",
  };
  // An answer of an action can be passed on as it is, and code in JavaScript can add anything.
  const more = {
    ok: false,
    number: "123",
    detail: "ada@example.com",
    constructor: "ada",
    status: 200,
    title: "t",
    retry: true,
  };
  const { body, status } = problem({ ...failure, ...more, request: "other" } as Failure);
  const { message, ...others } = failure;
  assert.deepEqual(body, { ...others, title: message, status: 422, request, retry: false });
  assert.equal(status, 422);
});

test("RFC 36 rule 35: of a code that a caller may not see, nothing is shown", () => {
  for (const code of ["plugin.load_failed", "schema.invalid_json", "csat.ada", "", "constructor"]) {
    const failure = {
      code,
      message: "ada@example.com",
      fields: ["ada"],
      faults: [{ field: "ada", expected: "ada" }],
      current: { version: 9, changed: ["ada"] },
      hook: "ada",
      action: "ada",
      fix: "ada",
    };
    assert.deepEqual(problem(failure, true), {
      status: 500,
      headers: forAll,
      fix: "Give the number in `request` to whoever runs the app. They find the reason with it.",
      body: {
        title: "Something went wrong in the app.",
        status: 500,
        code: "system.unexpected",
        request,
        retry: false,
      },
    });
  }
});

test("RFC 23 rule 55: the fix is that of the code, and never what an edge writes", () => {
  assert.equal(
    problem({ code: "data.not_found", fix: "ada" }).fix,
    "Check the ID, and whether you may see the record.",
  );
  assert.equal(problem({ code: "action.refused", message: "No.", fix: "ada" }).fix, undefined);
});

test("RFC 36 rules 33 and 36: whether the same request can work later, and when", () => {
  const cases: [code: string, everyActionHadKey: boolean | undefined, retry: boolean, after: string | undefined][] = [
    ["system.busy", undefined, true, "1"],
    ["workspace.unavailable", undefined, true, "1"],
    ["limit.exceeded", undefined, true, "1"],
    ["request.in_progress", undefined, true, undefined],
    ["request.too_slow", undefined, true, undefined],
    // Without a key, the same request could save everything twice.
    ["system.outcome_unknown", undefined, false, undefined],
    ["system.outcome_unknown", false, false, undefined],
    ["system.outcome_unknown", true, true, "1"],
    ["action.too_slow", true, false, undefined],
    ["limit.reached", true, false, undefined],
    ["access.denied", true, false, undefined],
  ];
  for (const [code, everyActionHadKey, retry, after] of cases) {
    const { body, headers } = problem({ code }, everyActionHadKey);
    assert.equal(body.retry, retry, code);
    assert.deepEqual(headers, { ...forAll, ...(after === undefined ? {} : { "retry-after": after }) }, code);
  }
});
