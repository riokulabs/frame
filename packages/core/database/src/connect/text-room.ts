// How much memory long texts take in this process, over all requests, tries of jobs and answers. Without a limit, a few people
// who read slowly could end the server for everybody.
import { getHeapStatistics } from "node:v8";

/** In memory a letter can take two bytes, and a text stands there by itself, in the answer, and in what goes to the connection. */
const copies = 6;
/** Whoever asks for no more goes on in any case, so ordinary lists work also when there is no room. */
const smallBytes = 100_000;

/** What one request, one try of a job or one answer holds. */
export interface HeldTexts {
  line: string | undefined;
  /** As they stand in memory. */
  bytes: number;
  isLarge: boolean;
}

/** `most`: how many bytes all may take together. */
export class TextRoom {
  readonly #most: number;
  /** How many hold more than a little. */
  #large = 0;
  readonly #byLine = new Map<string | undefined, number>();
  readonly #withoutHalf = new Set<string>();

  constructor(most: number) {
    this.#most = most;
  }

  /** The only company of an app may take all. */
  letHoldAll(line: string): void {
    this.#withoutHalf.add(line);
  }

  /** From now on it holds texts with so many bytes in place of what it held. Nothing changes if there is no room. */
  ask(held: HeldTexts, bytes: number): boolean {
    const more = bytes * copies - held.bytes;
    const own = this.#in(held.line) + more;
    const isFull = own > this.#mostOf(held.line) || own + this.#ofOthers(held.line) > this.#most;
    // If nobody else holds more than a little, each text can be read, on a small server too.
    const isAlone = this.#large === (held.isLarge ? 1 : 0);
    if (bytes > smallBytes && isFull && !isAlone) {
      return false;
    }
    this.setTexts(held, bytes);
    return true;
  }

  /** Without asking, for texts that are in memory already, or are no longer. */
  setTexts(held: HeldTexts, bytes: number): void {
    this.#set(held, { line: held.line, bytes: bytes * copies, isLarge: bytes > smallBytes });
  }

  /** An answer stands in memory once, as it goes out. */
  setAnswer(held: HeldTexts, bytes: number): void {
    this.#set(held, { line: held.line, bytes, isLarge: bytes > smallBytes });
  }

  moveTo(held: HeldTexts, line: string): void {
    this.#set(held, { ...held, line });
  }

  #set(held: HeldTexts, next: HeldTexts): void {
    this.#add(held, -1);
    Object.assign(held, next);
    this.#add(held, 1);
  }

  #mostOf(line: string | undefined): number {
    return line !== undefined && this.#withoutHalf.has(line) ? this.#most : this.#most / 2;
  }

  /**
   * What all other lines hold, each with no more than it may.
   *
   * An answer is never refused, so a line can hold more than its half with large ones that it reads slowly. That takes no room from
   * the others: an answer on its way stands outside of the memory that this is about.
   */
  #ofOthers(own: string | undefined): number {
    const others = [...this.#byLine].filter(([line]) => line !== own);
    return others.reduce((sum, [line, bytes]) => sum + Math.min(bytes, this.#mostOf(line)), 0);
  }

  #add({ line, bytes, isLarge }: HeldTexts, sign: 1 | -1): void {
    this.#large += isLarge ? sign : 0;
    const inLine = this.#in(line) + sign * bytes;
    if (inLine === 0) {
      this.#byLine.delete(line);
    } else {
      this.#byLine.set(line, inLine);
    }
  }

  #in(line: string | undefined): number {
    return this.#byLine.get(line) ?? 0;
  }
}

/** Half of the memory that Node.js allows for the values of the program. */
export const textRoom = new TextRoom(getHeapStatistics().heap_size_limit / 2);

/** All of one request, or of one try of a job. */
export class TextsOfRequest {
  readonly #held: HeldTexts = { line: undefined, bytes: 0, isLarge: false };
  /** Of the question that had the most. */
  #largest = 0;
  /** Of each loop that goes through a list, the page at which it is. */
  readonly #pages = new Map<object, number>();
  #isOver = false;

  /** `loop`: the question is for the next page of this loop. */
  ask(bytes: number, loop?: object): boolean {
    if (this.#isOver) {
      return true; // Its answer is made, or its time is over. What its code still does counts nowhere.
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
    if (this.#pages.delete(loop) && !this.#isOver) {
      textRoom.setTexts(this.#held, Math.max(this.#largest, ...this.#pages.values()));
    }
  }

  moveTo(line: string): void {
    textRoom.moveTo(this.#held, line);
  }

  /** The answer is made, and holds its own bytes until nothing more of it is sent. */
  answered(bytes: number, closed: Promise<void>): void {
    const { line } = this.#held;
    this.end();
    const answer: HeldTexts = { line, bytes: 0, isLarge: false };
    textRoom.setAnswer(answer, bytes);
    void closed.then(() => textRoom.setAnswer(answer, 0));
  }

  end(): void {
    this.#isOver = true;
    textRoom.setTexts(this.#held, 0);
  }
}
