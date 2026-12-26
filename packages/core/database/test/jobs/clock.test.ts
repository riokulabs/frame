// By which clock a job is due.
import assert from "node:assert/strict";
import { test } from "node:test";
import { tableOf } from "../../src/jobs/jobs.ts";

const unused = () => assert.fail("Nothing is asked.");

test("(S) S-055.3: a job is due by the clock of the server, and by another one only if somebody gives it", () => {
  const wordsOf = (engine: "postgres" | "mariadb", now?: () => Date) => {
    const { words } = tableOf(engine, unused, unused, now);
    return [words.now, words.later, words.since("at")];
  };
  assert.deepEqual(wordsOf("postgres"), [
    "clock_timestamp()",
    "clock_timestamp() + ? * interval '1 millisecond'",
    "CAST(EXTRACT(EPOCH FROM clock_timestamp() - at) * 1000 AS bigint)",
  ]);
  assert.deepEqual(wordsOf("mariadb"), [
    "UTC_TIMESTAMP(3)",
    "UTC_TIMESTAMP(3) + INTERVAL ? * 1000 MICROSECOND",
    "TIMESTAMPDIFF(MICROSECOND, at, UTC_TIMESTAMP(3)) DIV 1000",
  ]);
  const still = () => new Date("2026-01-05T09:00:00.120Z");
  const [there, here] = [
    "CAST('2026-01-05 09:00:00.120+00' AS timestamptz)",
    "CAST('2026-01-05 09:00:00.120' AS datetime(3))",
  ];
  assert.deepEqual(wordsOf("postgres", still), [
    there,
    `${there} + ? * interval '1 millisecond'`,
    `CAST(EXTRACT(EPOCH FROM ${there} - at) * 1000 AS bigint)`,
  ]);
  assert.deepEqual(wordsOf("mariadb", still), [
    here,
    `${here} + INTERVAL ? * 1000 MICROSECOND`,
    `TIMESTAMPDIFF(MICROSECOND, at, ${here}) DIV 1000`,
  ]);
});
