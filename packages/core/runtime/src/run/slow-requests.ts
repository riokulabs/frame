// Which requests were slow, and where their time went. In a rush, the log gets a few of them and the number of the others.
import type { Spent } from "@unpublished/database";
import type { About } from "../observe/observe.ts";

export type SlowRequest = Spent & { readonly route: string };
export type WhoseRequest = Pick<About, "request" | "workspace" | "caller" | "plugin">;
export interface SlowReport {
  slowRequest(slow: SlowRequest, whose: WhoseRequest): void;
  /** So many more were slow within the same second. */
  moreSlowRequests(count: number): void;
}

const mostInOne = 10;
const oneSecond = 1_000;

export class SlowRequests {
  readonly #leastMs: number;
  readonly #report: SlowReport;
  #told = 0;
  #others = 0;
  /** Until the end of the second that began with the first one. */
  #timer: NodeJS.Timeout | undefined;

  /** `leastMs` is `core.slowMs`. */
  constructor(leastMs: number, report: SlowReport) {
    this.#leastMs = leastMs;
    this.#report = report;
  }

  /** Call it once for each request, at the beginning of its answer. */
  ended(spent: Spent, whoseOf: () => WhoseRequest & { readonly route: string }): void {
    if (spent.ms < this.#leastMs) {
      return;
    }
    this.#timer ??= setTimeout(() => this.end(), oneSecond).unref();
    if (this.#told === mostInOne) {
      this.#others += 1;
      return;
    }
    this.#told += 1;
    const { route, ...whose } = whoseOf();
    this.#report.slowRequest({ ...spent, route }, whose);
  }

  /** The second is over, or the app stops. */
  end(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const others = this.#others;
    [this.#told, this.#others] = [0, 0];
    if (others > 0) {
      this.#report.moreSlowRequests(others);
    }
  }
}
