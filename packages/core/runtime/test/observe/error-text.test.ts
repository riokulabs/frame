// The text on standard error of an app that runs. run/full-output.test.ts has the same with real processes.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { type ErrorOutput, shareErrorText } from "../../src/observe/error-text.ts";

/** A stream whose reader stands still until `read`. */
class Stuck extends EventEmitter implements ErrorOutput {
  readonly arrived: string[] = [];
  #waiting: { text: string; done: (error?: Error) => void }[] = [];

  get writableLength(): number {
    return this.#waiting.reduce((sum, { text }) => sum + text.length, 0);
  }
  write(text: string, done: (error?: Error) => void): void {
    this.#waiting.push({ text, done });
  }
  read(): void {
    for (let next = this.#waiting.shift(); next !== undefined; next = this.#waiting.shift()) {
      this.arrived.push(next.text);
      next.done();
    }
  }
  /** Nobody will ever read it again. */
  close(): void {
    const error = Object.assign(new Error("write EPIPE"), { code: "EPIPE" });
    for (const { done } of this.#waiting.splice(0)) {
      done(error);
      this.emit("error", error);
    }
  }
}

test("more than 8 MB do not wait, and the reader hears what is missing and since when", () => {
  const output = new Stuck();
  let now = 0;
  const errors = shareErrorText(output, () => now).open();
  const line = `${"x".repeat(999_999)}\n`;
  for (let count = 0; count < 22; count += 1) {
    errors.write(line);
  }
  assert.equal(output.writableLength, 8_000_000);
  now = 40_400;
  output.read();
  assert.deepEqual(output.arrived.slice(8), ["14 messages are missing here, the first 40 seconds ago.\n"]);
});

test("apps that open and close leave no listener on the stream, and what is written late does not end the program", async () => {
  const output = new Stuck();
  const { open } = shareErrorText(output);
  for (let count = 0; count < 12; count += 1) {
    const [one, other] = [open(), open()];
    assert.equal(output.listenerCount("error"), 1);
    await Promise.all([one.end(), other.end()]);
    await nextTurn();
    assert.equal(output.listenerCount("error"), 0);
  }
  open().write("late\n");
  // Without a listener, this event would be thrown.
  output.close();
  assert.equal(output.listenerCount("error"), 1);
});

test("the last report has its whole second, however long ago another app in the process was closed", async () => {
  let now = 0;
  const errors = shareErrorText(new Stuck(), () => now);
  const [inner, outer] = [errors.open(), errors.open()];
  await inner.end();
  now = 5_000;
  await outer.end();
  now = 9_000;
  assert.deepEqual(await errors.beforeLast(), { milliseconds: 1_000, start: "" });
});

test("two apps that close at the same time both go on as soon as all is written", async () => {
  const output = new Stuck();
  const { open } = shareErrorText(output);
  const [one, other] = [open(), open()];
  one.write("text\n");
  const gone: string[] = [];
  void one.end().then(() => gone.push("one"));
  void other.end().then(() => gone.push("other"));
  output.read();
  await nextTurn(); // Long before the second is over that they wait at most.
  assert.deepEqual(gone, ["one", "other"]);
});
