// What the command `state` believes of what a socket says: a process of somebody else can have made it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { stateIn, stateInWords } from "../src/state-of-app.ts";

const well = {
  ...{ status: "ok", release: "1.2.0" },
  database: { status: "ok", engine: "postgres" },
  jobs: { status: "ok", failed: 0, schedules: [] },
  ...{ log: { status: "ok", dropped: 0 }, numbers: { status: "ok", sending: false } },
};

test("(S) only the known parts in their right form count, and nothing that was said reaches the terminal as a command", () => {
  assert.deepEqual(stateIn(JSON.stringify(well)), well);
  const strange = JSON.stringify({
    ...{ ...well, status: "problem", secret: "x", release: "1\u001b[2J" },
    database: { status: "fine", engine: "postgres" },
    jobs: {
      status: "problem",
      failed: -1,
      oldestSeconds: 1.5,
      fix: "do\u001b]0;this\nnow",
      schedules: [{ name: 1 }, null],
    },
    log: { status: "problem", dropped: "many", since: "x".repeat(501) },
  });
  const read = stateIn(strange);
  assert.ok(read);
  assert.deepEqual(read, {
    ...{ status: "problem", release: "1\u001b[2J" },
    jobs: { status: "problem", fix: "do\u001b]0;this\nnow", schedules: [] },
    ...{ log: { status: "problem" }, numbers: { status: "ok", sending: false } },
  });
  const lines = stateInWords({ ...read, socket: "0a1b2c3d.sock" });
  assert.ok(
    lines.every((line) => /^[ -~]*$/u.test(line)),
    JSON.stringify(lines),
  );
  for (const none of ["", "null", "[]", "{}", '{"status":"ok"}', '{"status":"ok","release":7}', "\u0000"]) {
    assert.equal(stateIn(none), undefined, none);
  }
});

test("each part says how it is, since when, and what to do", () => {
  const since = "2026-12-26T08:00:00.000Z";
  const shown = stateInWords({
    ...{ status: "problem", release: "1.2.0", socket: "0a1b2c3d.sock" },
    database: { status: "unknown" },
    jobs: {
      ...{ status: "problem", since, fix: "look at the log.", oldestSeconds: 92, failed: 3 },
      schedules: [{ name: "invoice.find", code: "job.failed", since, workspaces: 1 }],
    },
    log: { status: "ok", dropped: 0 },
    numbers: { status: "ok", sending: false },
  });
  assert.deepEqual(shown, [
    "Release 1.2.0, 0a1b2c3d.sock: problem",
    "  database: unknown",
    `  jobs: problem, since ${since}, the oldest is due for 92 seconds, 3 failed in the last 24 hours`,
    "    Fix: look at the log.",
    `    invoice.find fails since ${since} in 1 workspace: job.failed`,
    "  log: ok, since before the start",
    "  numbers: ok, since before the start, off",
  ]);
});
