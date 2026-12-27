import assert from "node:assert/strict";
import { test } from "node:test";
import { SlowRequests } from "../../src/run/slow-requests.ts";

test("S-057.1 a rush of 1,000 slow requests writes 10 lines and one with the number of the others, and the next second has its own", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const lines: (string | number)[] = [];
  const slow = new SlowRequests(1_000, {
    slowRequest: ({ ms, route }) => lines.push(`${route} ${ms}`),
    moreSlowRequests: (count) => lines.push(count),
  });
  const ends = (ms: number) =>
    slow.ended({ ms, waited: 0, database: 0, measured: 0, rest: ms, busy: 0, questions: 0 }, () => ({
      route: "GET /a",
    }));
  ends(999);
  for (let count = 0; count < 1_000; count += 1) {
    ends(1_000);
  }
  t.mock.timers.tick(1_000);
  assert.deepEqual(lines, [...Array.from({ length: 10 }, () => "GET /a 1000"), 990]);
  ends(2_000);
  slow.end();
  assert.deepEqual(lines.slice(11), ["GET /a 2000"]);
});
