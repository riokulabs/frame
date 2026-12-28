// Keeps what is made once and needed often. Whoever asks can choose what is made, so there is a limit.

/** The one that was not used for the longest time goes first. */
export class LastUsed<Value extends object | string> {
  readonly #all = new Map<string, Value>();
  readonly #most: number;

  constructor(most: number) {
    this.#most = most;
  }

  get(key: string, make: () => Value): Value {
    const value = this.#all.get(key) ?? make();
    this.#all.delete(key);
    this.#all.set(key, value);
    const [oldest] = this.#all.size > this.#most ? this.#all.keys() : [];
    if (oldest !== undefined) {
      this.#all.delete(oldest);
    }
    return value;
  }

  /** Nothing if it was never made, or not used for a long time. */
  known(key: string): Value | undefined {
    return this.#all.get(key);
  }

  put(key: string, value: Value): void {
    this.#all.delete(key);
    this.get(key, () => value);
  }

  /** Only if it is still this one: another can have taken its place since. */
  forget(key: string, value: Value): void {
    if (this.#all.get(key) === value) {
      this.#all.delete(key);
    }
  }
}
