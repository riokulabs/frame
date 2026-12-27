// Whoever hears of an answer while it is made: when it begins, how large it is, and when the app waits for the body.
import type { Readable } from "node:stream";

export class Hearing {
  #answer: () => void = () => {};
  #body: (() => () => void) | undefined;
  #whole: (bytes: number) => void = () => {};

  /** Called right before the first byte of an answer. Never if nobody gets one. */
  onAnswer(listener: () => void): void {
    this.#answer = listener;
  }

  /** Called when the app asks for the body. What it gives is called when all of it is there, or no more of it comes. */
  onBody(listener: () => () => void): void {
    this.#body = listener;
  }

  /** Hears how many bytes an answer has that is sent as a whole, right before that. */
  onWhole(listener: (bytes: number) => void): void {
    this.#whole = listener;
  }

  answerBegins(): void {
    this.#answer();
  }

  isWhole(bytes: number): void {
    this.#whole(bytes);
  }

  waitsForBody(incoming: Readable): void {
    const isThere = incoming.readableEnded ? undefined : this.#body?.();
    if (isThere !== undefined) {
      incoming.once("end", isThere).once("close", isThere);
    }
  }
}
