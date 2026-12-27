import assert from "node:assert/strict";
import { test } from "node:test";
import type { WindowEvent } from "@unpublished/contracts";
import { LastStart } from "../../src/dev/last-start.ts";

const every = { time: "2026-12-27T09:12:44.120Z", level: "info", release: "1.0.0" } as const;

test("(S) S-103.1: after signing up was open, off and open again, the last thing that is said is that it is open", () => {
  const starts = new LastStart();
  const saidAt = (setting: "security.allowed" | "start.sign_up_off", hasRun = true) => {
    const isSeen = starts.next("desk@localhost:5432");
    const events = ["start.app", setting, ...(hasRun ? ["app.running"] : [])];
    return events.filter((event) => isSeen({ ...every, event } satisfies WindowEvent));
  };
  assert.deepEqual(saidAt("security.allowed"), ["start.app", "security.allowed", "app.running"]);
  assert.deepEqual(saidAt("security.allowed"), ["app.running"]);
  assert.deepEqual(saidAt("start.sign_up_off"), ["start.sign_up_off", "app.running"]);
  assert.deepEqual(saidAt("security.allowed", false), ["security.allowed"]);
  assert.deepEqual(saidAt("security.allowed"), ["security.allowed", "app.running"]);
});
