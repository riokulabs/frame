// Whether anybody still waits for an answer. Nearly every request ends without a word about it, and an AbortSignal costs more
// than all the rest of this, so there is one only for whoever reads it.

export class CallerGone {
  readonly #listeners: (() => void)[] = [];
  #hasLeft = false;
  #controller: AbortController | undefined;

  get hasLeft(): boolean {
    return this.#hasLeft;
  }

  /** Always the same one. Aborted from the beginning if the caller has left before anybody asked. */
  get signal(): AbortSignal {
    if (this.#controller === undefined) {
      this.#controller = new AbortController();
      if (this.#hasLeft) {
        this.#controller.abort();
      }
    }
    return this.#controller.signal;
  }

  /** Called once, at the moment when the caller leaves. Whoever asks after that is not called, as with a signal. */
  onLeft(listener: () => void): void {
    this.#listeners.push(listener);
  }

  leave(): void {
    if (this.#hasLeft) {
      return;
    }
    this.#hasLeft = true;
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch (error) {
        // As a signal does it: the others still hear of it, and the error is not lost.
        process.nextTick(() => {
          throw error;
        });
      }
    }
    this.#controller?.abort();
  }
}
