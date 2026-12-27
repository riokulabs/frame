// Passes on what several processes write, in whole lines, so that no line is cut by one of another process.

import type { Readable, Writable } from "node:stream";
import { setTimeout as pause } from "node:timers/promises";

/** In bytes. More without an end of the line is passed on as it is. */
const longestLine = 1_000_000;
const mostEndMs = 1_000;
const lineEnd = 0x0a;

export class Lines {
  readonly #output: Writable;
  readonly #sources = new Set<Readable>();
  readonly #ended: Promise<unknown>[] = [];

  constructor(output: Writable) {
    this.#output = output;
    output.on("drain", () => this.#goOn());
    output.on("error", (error) => {
      if ("code" in error && ["EPIPE", "ECONNRESET"].includes(String(error.code))) {
        // Nobody reads it any more. The others hear it in the same way, as if they had written there themselves.
        for (const source of this.#sources) {
          source.destroy();
        }
      } else {
        this.#goOn();
      }
    });
  }

  add(source: Readable): void {
    let waiting: Buffer[] = [];
    let size = 0;
    const pass = (last: Buffer) => {
      const all = Buffer.concat([...waiting, last]);
      waiting = [];
      size = 0;
      this.#write(all);
    };
    this.#sources.add(source);
    source.on("data", (chunk: Buffer) => {
      const end = chunk.lastIndexOf(lineEnd) + 1;
      if (end > 0) {
        pass(chunk.subarray(0, end));
      }
      const rest = chunk.subarray(end);
      if (size + rest.length > longestLine) {
        pass(rest);
      } else if (rest.length > 0) {
        waiting.push(rest);
        size += rest.length;
      }
    });
    source.on("error", () => {});
    this.#ended.push(
      new Promise<void>((resolve) => {
        source.on("close", () => {
          if (size > 0) {
            pass(Buffer.alloc(0));
          }
          this.#sources.delete(source);
          resolve();
        });
      }),
    );
  }

  /** A whole line of the first process itself. */
  say(line: string): void {
    this.#write(Buffer.from(line));
  }

  /** Waits until everything has arrived, but 1 second at most. */
  async end(): Promise<void> {
    const all = Promise.all(this.#ended).then(
      () => new Promise<void>((resolve) => this.#output.write("", () => resolve())),
    );
    await Promise.race([all, pause(mostEndMs)]);
  }

  /** While the output takes nothing, nobody reads the pipes. So each of the others notices it, and drops entries of its own log. */
  #write(bytes: Buffer): void {
    if (!this.#output.write(bytes)) {
      for (const source of this.#sources) {
        source.pause();
      }
    }
  }

  #goOn(): void {
    for (const source of this.#sources) {
      source.resume();
    }
  }
}
