// Shows what the app writes, in the order in which it comes, as fast as the terminal takes it (RFC 54 rules 2, 8, 10 and 12).
import { write } from "node:fs";
import type { Readable } from "node:stream";
import { setImmediate as nextTurn, setTimeout as pause } from "node:timers/promises";
import { promisify } from "node:util";
import type { WindowEvent } from "@unpublished/contracts";
import type { Said } from "./words.ts";

type Output = 1 | 2;
/** Not `process.stdout.write`: at a terminal that takes nothing, it would hold up this whole process, and with it a stop. */
const writeSome = promisify(write);

/** In milliseconds. For what is still in the pipes when the app has ended: a program that it started can keep them open. */
const lastWords = 1_000;
const beforeNextTry = 5;
/** In characters. Our own events are far shorter. */
const longestLine = 1_000_000;

/** Both outputs of this process. Several apps, one after the other, can write to it. */
export class Terminal {
  /** What was written last to each output, once it is through. */
  readonly #last = { 1: Promise.resolve(), 2: Promise.resolve() };
  readonly #isClosed = { 1: false, 2: false };
  #waiting = 0;

  get isBusy(): boolean {
    return this.#waiting > 0;
  }

  /** Fulfilled when all of it is through that was given until now. */
  async written(): Promise<void> {
    await Promise.all([this.#last[1], this.#last[2]]);
  }

  /** Waits until it is written. Without a reader, it is lost. */
  write(output: Output, what: string | Buffer): Promise<void> {
    this.#waiting += 1;
    const before = this.#last[output];
    this.#last[output] = before.then(async () => {
      await this.#writeAll(output, Buffer.from(what));
      this.#waiting -= 1;
    });
    return this.#last[output];
  }

  async #writeAll(output: Output, bytes: Buffer): Promise<void> {
    for (let at = 0; at < bytes.length && !this.#isClosed[output]; ) {
      try {
        at += (await writeSome(output, bytes, at)).bytesWritten;
      } catch (error) {
        const isFull = error instanceof Error && "code" in error && error.code === "EAGAIN";
        this.#isClosed[output] = !isFull;
        await pause(beforeNextTry);
      }
    }
  }
}

/** Shows one app. */
export class Shower {
  readonly #say: (event: WindowEvent) => Said | undefined;
  readonly #terminal: Terminal;
  readonly #pipes: readonly Readable[];
  readonly #allEnded: Promise<unknown>;

  /** `stdio` as `spawn` gives it, with the events in the fourth place. `say` gives nothing for what nobody has to see. */
  constructor(
    [, stdout, stderr, events]: readonly unknown[],
    say: (event: WindowEvent) => Said | undefined,
    terminal: Terminal,
  ) {
    this.#say = say;
    this.#terminal = terminal;
    this.#pipes = [stdout, stderr, events] as Readable[];
    this.#allEnded = Promise.all([
      this.#pass(stdout as Readable, 1),
      this.#pass(stderr as Readable, 2),
      this.#showEvents(events as Readable),
    ]);
  }

  /** Once the app has ended: waits for what it had written. */
  async end(): Promise<void> {
    let isOver = false;
    const ended = this.#allEnded.then(() => {
      isOver = true;
    });
    do {
      await Promise.race([ended, pause(lastWords)]);
    } while (!isOver && this.#terminal.isBusy);
    for (const pipe of this.#pipes) {
      pipe.destroy();
    }
    await this.#terminal.written();
  }

  /** Unchanged. The next part is read only when this one is written, so whoever prints waits as at a terminal. */
  async #pass(pipe: Readable, output: Output): Promise<void> {
    for await (const bytes of whole(pipe)) {
      await this.#terminal.write(output, bytes);
    }
  }

  async #showEvents(pipe: Readable): Promise<void> {
    let rest = "";
    for await (const bytes of whole(pipe)) {
      const lines = (rest + bytes.toString("latin1")).split("\n");
      rest = lines.pop() ?? "";
      if (rest.length > longestLine) {
        rest = "";
      }
      for (const line of lines) {
        const event = eventIn(line);
        if (event !== undefined) {
          await nextTurn(); // What the app printed before this event was read by then.
          const said = this.#say(event);
          if (said !== undefined) {
            await this.#terminal.write(said.output, said.text);
          }
        }
      }
    }
  }
}

/** An error of the pipe, or its end from here, is its end. */
async function* whole(pipe: Readable): AsyncGenerator<Buffer> {
  try {
    yield* pipe;
  } catch {}
}

/** Any code in the app can write to the pipe, so what has another form is no event. */
function eventIn(line: string): WindowEvent | undefined {
  try {
    const { event, values = {} } = JSON.parse(line);
    return typeof event === "string" && typeof values === "object" && values !== null
      ? { ...JSON.parse(line), values }
      : undefined;
  } catch {
    return undefined;
  }
}
