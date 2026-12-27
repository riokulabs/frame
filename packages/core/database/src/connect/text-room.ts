// How much memory long texts take in this process, over all requests, tries of jobs and answers. Without a limit, a few people
// who read slowly could end the server for everybody.
import { getHeapStatistics } from "node:v8";

/** In memory a letter can take two bytes, and a text stands there by itself, in the answer, and in what goes to the connection. */
const copies = 6;
/** Whoever asks for no more goes on in any case, so ordinary lists work also when there is no room. */
const freeBytes = 100_000;

/** What one request, one try of a job or one answer holds. */
export interface HeldTexts {
  line: string | undefined;
  bytes: number;
}

/** `most`: how many bytes all texts may take together, as they stand in memory. */
export class TextRoom {
  readonly #most: number;
  #held = 0;
  readonly #byLine = new Map<string, number>();
  readonly #withoutHalf = new Set<string>();

  constructor(most: number) {
    this.#most = most;
  }

  /** The only company of an app may take all. */
  letHoldAll(line: string): void {
    this.#withoutHalf.add(line);
  }

  /** From now on it holds this in place of what it held. Nothing changes if there is no room. */
  ask(held: HeldTexts, bytes: number): boolean {
    const others = this.#held - held.bytes * copies;
    const inLine = this.#in(held.line) - held.bytes * copies;
    const more = bytes * copies;
    const mostInLine = held.line !== undefined && this.#withoutHalf.has(held.line) ? this.#most : this.#most / 2;
    // If nobody else holds anything, each text can be read, on a small server too.
    if (bytes > freeBytes && others > 0 && (others + more > this.#most || inLine + more > mostInLine)) {
      return false;
    }
    this.set(held, bytes);
    return true;
  }

  /** For what is in memory already, or is no longer. */
  set(held: HeldTexts, bytes: number, line = held.line): void {
    this.#add(held.line, -held.bytes);
    held.line = line;
    held.bytes = bytes;
    this.#add(line, bytes);
  }

  #add(line: string | undefined, bytes: number): void {
    this.#held += bytes * copies;
    if (line === undefined) {
      return;
    }
    const inLine = this.#in(line) + bytes * copies;
    if (inLine === 0) {
      this.#byLine.delete(line);
    } else {
      this.#byLine.set(line, inLine);
    }
  }

  #in(line: string | undefined): number {
    return line === undefined ? 0 : (this.#byLine.get(line) ?? 0);
  }
}

/** Half of the memory that Node.js allows for the values of the program. */
export const textRoom = new TextRoom(getHeapStatistics().heap_size_limit / 2);

/** All of one request, or of one try of a job. */
export class TextsOfRequest {
  readonly #held: HeldTexts = { line: undefined, bytes: 0 };
  /** Of the question that had the most. */
  #largest = 0;
  /** Of each loop that goes through a list, the page at which it is. */
  readonly #pages = new Map<object, number>();
  #isOver = false;

  /** `loop`: the question is for the next page of this loop. */
  ask(bytes: number, loop?: object): boolean {
    if (this.#isOver) {
      return true; // Its answer is on the way. What its code still does counts nowhere.
    }
    const others = [...this.#pages].map(([one, held]) => (one === loop ? 0 : held));
    if (!textRoom.ask(this.#held, Math.max(this.#largest, bytes, ...others))) {
      return false;
    }
    if (loop === undefined) {
      this.#largest = Math.max(this.#largest, bytes);
    } else {
      this.#pages.set(loop, bytes);
    }
    return true;
  }

  leavePage(loop: object): void {
    if (this.#pages.delete(loop)) {
      textRoom.set(this.#held, Math.max(this.#largest, ...this.#pages.values()));
    }
  }

  moveTo(line: string): void {
    textRoom.set(this.#held, this.#held.bytes, line);
  }

  /** The answer is made, and holds its own bytes until nothing more of it is sent. */
  answered(bytes: number, closed: Promise<void>): void {
    const { line } = this.#held;
    this.end();
    const answer: HeldTexts = { line, bytes: 0 };
    textRoom.set(answer, bytes);
    void closed.then(() => textRoom.set(answer, 0));
  }

  end(): void {
    this.#isOver = true;
    textRoom.set(this.#held, 0);
  }
}
