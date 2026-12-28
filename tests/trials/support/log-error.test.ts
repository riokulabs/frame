// Which entries in the log of a server count as an error.
import assert from "node:assert/strict";
import { test } from "node:test";
import { errorIn } from "./log-error.ts";

test("an error in the log of a server counts also without a code, as the code of an app throws it", () => {
  const at = { at: ["routes/x.ts:1:1"] };
  const entries = [
    { level: "error", event: "system.unexpected", error: at },
    { level: "error", event: "app.not_awaited", error: at },
    { level: "warn", event: "job.failed_try", error: { code: "job.worker_lost" } },
    { level: "warn", event: "run.warning", error: { code: "route.for_all_members" } },
    { level: "warn", event: "run.warning", error: { code: "route.open" } },
    { level: "info", event: "server.listening", values: { port: 3000 } },
  ];
  assert.deepEqual(
    entries.map((entry) => errorIn(entry)),
    ["system.unexpected", "app.not_awaited", "job.worker_lost", undefined, undefined, undefined],
  );
});
