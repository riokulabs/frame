// What each event is in words, and that no text of the app can leave its line (RFC 54 rules 8, 10 and 43).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { WindowEvent } from "@unpublished/contracts";
import { inWordsOf } from "../../src/window/words.ts";

const said = (event: string, values?: WindowEvent["values"], app = "helpdesk", about: Partial<WindowEvent> = {}) =>
  inWordsOf(
    { time: "2027-01-14T09:12:43.120Z", level: "info", event, release: "0.3.0", ...(values && { values }), ...about },
    app,
  );

test("RFC 54 rule 10: only that the app runs goes to standard output, with its address and the time in seconds", () => {
  assert.deepEqual(said("app.running", { address: "http://localhost:3000", milliseconds: 1449 }), {
    output: 1,
    text: "helpdesk is running at http://localhost:3000, after 1.4 seconds\n",
  });
  assert.deepEqual(said("window.link", { link: "http://localhost:3000/.try/8Jx0" }), {
    output: 2,
    text: "This app runs in development. It answers only this computer, and only through this link:\n  http://localhost:3000/.try/8Jx0\n",
  });
  assert.deepEqual(said("log.missing", { dropped: 12, seconds: 3.5 }), {
    output: 2,
    text: "Of what the app told this window, 12 lines are missing. The first of them came 3.5 seconds ago.\n",
  });
});

test("RFC 54 rule 37: a try of a job is one line, with how it ended and the number of its request", () => {
  const about = { job: "invoice.receipt", request: "a".repeat(32) };
  for (const [result, words] of [
    ["done", "is done"],
    ["again", "did not succeed, and is tried again"],
    ["failed", "has failed, and nobody tries it again"],
  ] as const) {
    assert.deepEqual(said("job.ended", { result, milliseconds: 12 }, "helpdesk", about), {
      output: 2,
      text: `The job invoice.receipt ${words}. It ran for 12 ms, for the request ${about.request}.\n`,
    });
  }
});

test("RFC 54 rule 10: an event without words of its own is shown by its name", () => {
  assert.deepEqual(said("action.output_cut"), { output: 2, text: "action.output_cut\n" });
  assert.deepEqual(said("constructor"), { output: 2, text: "constructor\n" });
});

test("(S) RFC 54 rule 43: a line break or a code for the terminal stays inside its line, wherever it stands", () => {
  const bad = "a\nb\u001b[2J";
  const shown = '"a\\nb\\u001b[2J"';
  const running = said("app.running", { address: bad, milliseconds: 0 }, bad);
  assert.equal(running.text, `${shown} is running at ${shown}, after 0.0 seconds\n`);
  assert.equal(said("window.link", { link: bad }).text.split("\n")[1], `  ${shown}`);
  assert.equal(said(bad).text, `${shown}\n`);
});
