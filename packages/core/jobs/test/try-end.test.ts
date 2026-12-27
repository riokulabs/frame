// When a job is tried again, and when it is over.
import assert from "node:assert/strict";
import { test } from "node:test";
import { RefusedByCode } from "@unpublished/contracts";
import { RaisedDataError } from "@unpublished/data";
import { DatabaseError } from "@unpublished/database";
import { endBeforeCode, endWith, JobEnded, nextTryAfter } from "../src/try-end.ts";

const last = 1 - Number.EPSILON;
const minutes = 60_000;

test("the pause before the next try grows from up to 5 seconds to up to an hour, and the tenth try is the last", () => {
  const limits = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((count) =>
    nextTryAfter({ try: count, sinceDueMs: 0 }, { tries: 10 }, last),
  );
  assert.deepEqual(limits, [4_999, 9_999, 19_999, 39_999, 79_999, 159_999, 319_999, 639_999, 1_279_999]);
  assert.equal(nextTryAfter({ try: 1, sinceDueMs: 0 }, { tries: 10 }, 0), 0);
  assert.equal(nextTryAfter({ try: 10, sinceDueMs: 0 }, { tries: 10 }, 0), undefined);
  assert.equal(nextTryAfter({ try: 1, sinceDueMs: 0 }, { tries: 1 }, 0), undefined);
  assert.equal(nextTryAfter({ try: 30, sinceDueMs: 0 }, { seconds: 604_800 }, last), 60 * minutes - 1);
});

test("with a time in place of tries, the last one is due when the time is over", () => {
  const next = (sinceDueMs: number) => nextTryAfter({ try: 8, sinceDueMs }, { seconds: 600 }, last);
  assert.deepEqual([next(9 * minutes), next(10 * minutes), next(11 * minutes)], [1 * minutes, undefined, undefined]);
});

test("(S) the error decides whether it is tried again, and only a code of ours is saved", () => {
  const foreign = (code: unknown) => Object.assign(new Error("connect to 10.0.0.7"), { code });
  const [failed, again] = ["failed", "again"];
  for (const [error, how, code] of [
    [new JobEnded("job.given_up", "The customer is gone."), failed, "job.given_up"],
    [new JobEnded("auth.principal_inactive", ""), failed, "auth.principal_inactive"],
    [new RefusedByCode("Not this one."), failed, "action.refused"],
    [new RaisedDataError("data.not_found", ""), failed, "data.not_found"],
    [new RaisedDataError("access.denied", ""), failed, "access.denied"],
    [new RaisedDataError("data.conflict", ""), again, "data.conflict"],
    [new DatabaseError("database.unavailable", ""), again, "database.unavailable"],
    [new DatabaseError("database.busy", ""), again, "database.busy"],
    [new Error("no"), again, "job.failed"],
    ["a text", again, "job.failed"],
    [undefined, again, "job.failed"],
    [foreign("ECONNREFUSED"), again, "job.failed"],
    // Code can change an error of ours that it caught, and write any text into it.
    [new RaisedDataError("card 4111" as never, ""), again, "job.failed"],
    // It only looks like one of ours.
    [foreign("data.not_found"), again, "job.failed"],
    [foreign("card 4111"), again, "job.failed"],
  ] as const) {
    assert.deepEqual(endWith(error), { how, code, error });
  }
  // Before its code has run, a missing connection is not the fault of the job.
  for (const code of ["database.busy", "database.unavailable"] as const) {
    assert.deepEqual(endBeforeCode(new DatabaseError(code, "")), { how: "back", afterMs: 5_000, code });
  }
  const suspended = new JobEnded("auth.principal_inactive", "");
  assert.deepEqual(endBeforeCode(suspended), { how: failed, code: suspended.code, error: suspended });
});
