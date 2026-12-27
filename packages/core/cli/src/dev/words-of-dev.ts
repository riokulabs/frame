// What `dev` says to the process of an app over the pipe, each word in a line of its own.
import type { Interface } from "node:readline";

export class Words {
  readonly #waiting: object[] = [];
  #wanted: ((word: object | undefined) => void) | undefined;
  #isOver = false;

  constructor(lines: Interface, onDebugger: (word: "close" | "open") => void) {
    lines.on("line", (line) => {
      const word = JSON.parse(line) as { readonly debugger?: "close" | "open" };
      if (word.debugger !== undefined) {
        onDebugger(word.debugger);
      } else if (this.#wanted === undefined) {
        this.#waiting.push(word);
      } else {
        this.#give(word);
      }
    });
    lines.on("close", () => {
      this.#isOver = true;
      this.#give(undefined);
    });
  }

  /** The next one about the app. Nothing once `dev` has ended. */
  next(): Promise<object | undefined> {
    const word = this.#waiting.shift();
    return word !== undefined || this.#isOver
      ? Promise.resolve(word)
      : new Promise((resolve) => {
          this.#wanted = resolve;
        });
  }

  #give(word: object | undefined): void {
    this.#wanted?.(word);
    this.#wanted = undefined;
  }
}
