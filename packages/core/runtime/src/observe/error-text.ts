// What an app writes to standard error while it runs. Nobody waits for it, so a reader that stands still holds up nothing.
// Only the last report of a process waits.
import { writeSync } from "node:fs";
import { type Output, writer } from "./log.ts";

/** One app's hold on standard error, which all apps in a process share. */
export interface ErrorText {
  write(text: string): void;
  /** Waits until all of it is written, but 1 second at most. Call it once. */
  end(): Promise<void>;
}
/** `process.stderr` is one. */
export interface ErrorOutput extends Output {
  off(event: "error", hear: () => void): unknown;
}

const mostEndMs = 1_000;
const ignore = () => {}; // Each write hears of its own error. Without a listener, the first one would end the program.

const missing = (dropped: number, seconds: number) => {
  const are = dropped === 1 ? "1 message is" : `${dropped} messages are`;
  return `${are} missing here, the first ${Math.round(seconds)} seconds ago.\n`;
};

export function shareErrorText(output: ErrorOutput, now: () => number = Date.now) {
  let holders = 0;
  // Only as long as an app is open or something is still written: the stream belongs to the program.
  const hold = () => {
    if (holders === 0) {
      output.on("error", ignore);
    }
    holders += 1;
  };
  const release = () => {
    // The event comes after the write has heard of its error.
    setImmediate(() => {
      holders -= 1;
      if (holders === 0) {
        output.off("error", ignore);
      }
    });
  };
  const held: Output = {
    get writableLength() {
      return output.writableLength;
    },
    write(text, done) {
      hold();
      output.write(text, (error) => {
        done(error);
        release();
      });
    },
    on: () => undefined,
  };
  const { write, end } = writer(held, now, missing);
  /** When the last app began to end. What still waits then and the last report have one second together. */
  let began: number | undefined;
  /** Also when it is text of a plugin that still waits: a part of a line may stand there without its end. */
  const lineStart = () => (output.writableLength === 0 ? "" : "\n");
  /** Fulfilled when nothing waits any more, whoever wrote it, or after `milliseconds`. */
  const emptied = async (milliseconds: number) => {
    const done = Promise.withResolvers<void>();
    const timer = setTimeout(done.resolve, milliseconds);
    held.write("", () => done.resolve());
    await done.promise;
    clearTimeout(timer);
  };
  return {
    open(): ErrorText {
      hold();
      began = undefined;
      return {
        write: (text) => {
          if (text !== "") {
            write(text);
          }
        },
        async end() {
          began ??= performance.now();
          await end();
          release();
        },
      };
    },
    lineStart,
    /** For the last report of the process: how long it may take, and what has to stand before it. */
    async beforeLast(): Promise<{ readonly milliseconds: number; readonly start: string }> {
      began ??= performance.now();
      const left = () => Math.max(0, (began ?? 0) + mostEndMs - performance.now());
      if (output.writableLength > 0) {
        await emptied(left());
      }
      return { milliseconds: left(), start: lineStart() };
    },
  };
}

let shared: ReturnType<typeof shareErrorText> | undefined;
const ofProcess = () => {
  shared ??= shareErrorText(process.stderr);
  return shared;
};
export const openErrorText = (): ErrorText => ofProcess().open();

/** Before the process ends: first what still waits, and then this. Both together have 1 second. */
export async function writeLast(text: string): Promise<void> {
  if (text !== "") {
    const { milliseconds, start } = await ofProcess().beforeLast();
    writeWaiting(2, `${start}${text}`, milliseconds);
  }
}

/** For a process that ends at this moment, so nothing can run any more. */
export const writeNow = (text: string): void => writeWaiting(2, `${shared?.lineStart() ?? ""}${text}`, mostEndMs);

/** The one line on standard output that says that the app runs. */
export const sayStart = (text: string): void => writeWaiting(1, text, mostEndMs);

/** Writes all of it before it returns. A pipe takes only a part at a time, and after `milliseconds` nobody reads it any more. */
function writeWaiting(output: 1 | 2, text: string, milliseconds: number): void {
  const bytes = Buffer.from(text);
  const until = performance.now() + milliseconds;
  let written = 0;
  while (written < bytes.length) {
    try {
      written += writeSync(output, bytes, written);
    } catch (error) {
      const isFull = error instanceof Error && "code" in error && error.code === "EAGAIN";
      if (!isFull || performance.now() > until) {
        return;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
}
