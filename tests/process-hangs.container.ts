import "../scripts/check/containers/in-container.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { isThere } from "./support/dev.ts";
import { ask, processesIn, so, started } from "./support/processes.ts";

// It takes over 30 seconds: only after that time does silence mean that a process hangs.
test("one process in an endless loop: the other one goes on answering, and it is replaced", {
  timeout: 55_000,
}, async (t) => {
  const { app, child, ended, processes } = await started(t, 2);
  void ask("/loop");
  await so(app, "it loops", () => /^looping$/mu.test(app.text));
  const answers: string[] = [];
  for (let count = 0; count < 10; count += 1) {
    void ask("/hello").then((answer) => answers.push(answer));
  }
  // One of them can wait at the process that hangs.
  await so(app, "the others are answered", () => answers.filter((answer) => answer === "hello").length >= 9);
  await so(
    app,
    "there are two again",
    () => processesIn(app.text).filter(isThere).length === 2 && processesIn(app.text).length === 3,
    40,
  );
  assert.equal(processes.filter(isThere).length, 1);
  assert.match(app.text, /"event":"process\.silent"/u);
  child.kill("SIGTERM");
  assert.deepEqual(await ended, [0, null]);
});
