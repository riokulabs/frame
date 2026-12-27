// Asks for many listeners at once, although the code for each is written as for one (RFC 68 rule 39).

import { setImmediate } from "node:timers/promises";

/** So many stand in one statement. */
const mostInOne = 200;
/** So many go on at once. Then every request has its turn. */
const mostAtOnce = 50;

interface Waiting {
  readonly kind: string;
  readonly one: unknown;
  readonly each: (all: readonly never[]) => Promise<readonly unknown[]>;
  readonly most: number;
  readonly resolve: (answer: never) => void;
  readonly reject: (error: unknown) => void;
}

/**
 * As soon as each of them waits for an answer or has ended, all that they ask goes out: for each kind one question, one
 * after the other. Then all go on. So nobody asks alone, and there is never more than one question at a time.
 */
export class Together {
  #running = 0;
  #waiting: Waiting[] = [];

  /** Each has its own outcome. */
  async run(works: readonly (() => Promise<void>)[]): Promise<readonly PromiseSettledResult<void>[]> {
    this.#running += works.length;
    return Promise.allSettled(
      works.map(async (work, index) => {
        try {
          await turnOf(index);
          await work();
        } finally {
          this.#running -= 1;
          this.#askIfAllWait();
        }
      }),
    );
  }

  /**
   * `each` gives the answers in the order of what it gets. Of several for one kind, any may be taken. So the kind names all
   * that `each` depends on, such as the company: an address can mean another one than when the page was opened.
   */
  ask<One, Answer>(
    kind: string,
    one: One,
    each: (all: readonly One[]) => Promise<readonly Answer[]>,
    most = mostInOne,
  ): Promise<Answer> {
    const { promise, resolve, reject } = Promise.withResolvers<Answer>();
    this.#waiting.push({ kind, one, each, most, resolve, reject });
    this.#askIfAllWait();
    return promise;
  }

  #askIfAllWait(): void {
    if (this.#waiting.length > 0 && this.#waiting.length >= this.#running) {
      const waiting = this.#waiting;
      this.#waiting = [];
      void askAll(waiting);
    }
  }
}

/** The first ones at once, and the others later. */
async function turnOf(index: number): Promise<void> {
  for (let turn = 0; turn < Math.floor(index / mostAtOnce); turn += 1) {
    await setImmediate();
  }
}

async function askAll(waiting: readonly Waiting[]): Promise<void> {
  const goOn: (() => void)[] = [];
  for (const some of Map.groupBy(waiting, ({ kind }) => kind).values()) {
    const most = some[0]?.most ?? mostInOne;
    for (let from = 0; from < some.length; from += most) {
      goOn.push(...(await answersFor(some.slice(from, from + most))));
    }
  }
  for (const [index, one] of goOn.entries()) {
    if (index % mostAtOnce === 0) {
      await setImmediate();
    }
    one();
  }
}

async function answersFor(some: readonly Waiting[]): Promise<readonly (() => void)[]> {
  try {
    const answers = (await some[0]?.each(some.map(({ one }) => one as never))) ?? [];
    if (answers.length !== some.length) {
      throw new TypeError("There is not one answer for each that asked.");
    }
    return some.map(
      ({ resolve }, index) =>
        () =>
          resolve(answers[index] as never),
    );
  } catch (error) {
    return some.map(
      ({ reject }) =>
        () =>
          reject(error),
    );
  }
}
