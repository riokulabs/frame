// Those who wait in one line, in the order in which they came. Changing and reading are kept apart, so that the first of each is
// found without a look at a thousand others.

/** A change is a transaction that can write. Everything else reads. */
export type WorkKind = "change" | "read";
export const otherKind: Readonly<Record<WorkKind, WorkKind>> = { change: "read", read: "change" };

export class WaitingLine<Waiter> {
  /** With the number of each, which rises. */
  readonly #waiting: Readonly<Record<WorkKind, Map<Waiter, number>>> = { change: new Map(), read: new Map() };
  #count = 0;

  get size(): number {
    return this.#waiting.change.size + this.#waiting.read.size;
  }

  sizeOf(kind: WorkKind): number {
    return this.#waiting[kind].size;
  }

  add(waiter: Waiter, kind: WorkKind): void {
    this.#count += 1;
    this.#waiting[kind].set(waiter, this.#count);
  }

  /** Whether they were there. */
  delete(waiter: Waiter): boolean {
    return this.#waiting.change.delete(waiter) || this.#waiting.read.delete(waiter);
  }

  /** Of which kind the one is that came first. */
  firstKind(): WorkKind | undefined {
    const [change] = this.#waiting.change.values();
    const [read] = this.#waiting.read.values();
    if (read === undefined) {
      return change === undefined ? undefined : "change";
    }
    return change !== undefined && change < read ? "change" : "read";
  }

  first(kind: WorkKind): Waiter | undefined {
    const [waiter] = this.#waiting[kind].keys();
    return waiter;
  }

  all(): Waiter[] {
    const all = [...this.#waiting.change, ...this.#waiting.read];
    return all.toSorted(([, one], [, other]) => one - other).map(([waiter]) => waiter);
  }

  clear(): void {
    this.#waiting.change.clear();
    this.#waiting.read.clear();
  }
}
