// The requests that run now, and how one is broken off (RFC 36 rules 31, 38 and 41).
import { randomUUID } from "node:crypto";
import type { Socket } from "node:net";
import type { ActionAnswer } from "@unpublished/contracts";
import { type Exchange, problemOf } from "../answer/answer.ts";

export interface BrokenOff {
  readonly event: "server.broken_off";
  /** How many requests. */
  readonly requests: number;
  /** For each action that succeeded or had not ended: in how many of them. */
  readonly actions: Readonly<Record<string, number>>;
}
export interface Limits {
  /** Until a request without an answer is broken off, in milliseconds. */
  readonly answer: number;
}

/** So many times within the limit, one timer looks at all requests. More often would cost more, and end them less late. */
const looks = 32;

const unknown = "system.outcome_unknown";

/** Node.js draws the random part of a UUID for many at once, and asking for 16 bytes each time costs much more. */
export const newRequestNumber = (): string => randomUUID().replaceAll("-", "");

export class RunningRequest {
  readonly number = newRequestNumber();
  readonly exchange: Exchange;
  /** What a page of another address needs to read the answer. */
  headers: Readonly<Record<string, string>> = {};
  everyActionHadKey = true;
  /** The code of the failure that it was answered with. A caller may have got another one that says less. */
  failure: string | undefined;
  /** The rest is for the line that a developer sees. This is what the code of a plugin asked for, the first action before all else. */
  asked: { readonly kind: "action" | "record" | "list"; readonly name: string } | undefined;
  /** The name of the route that it was for, once the checks have found it. */
  route: string | undefined;
  isStranger = false;
  user: string | undefined;
  asker: unknown;
  /** From then on, nothing more is sent or begun for it. */
  isBrokenOff = false;
  /** Those that succeeded, or have not ended. */
  readonly actions: string[] = [];
  /** Its caller has left, and its code has not ended. */
  stillRuns: Promise<unknown> | undefined;
  readonly #over = Promise.withResolvers<void>();
  #mayHaveActedOutside = false;

  constructor(exchange: Exchange) {
    this.exchange = exchange;
  }

  /** Fulfilled when its code has ended, or when the time that it has for an answer is over, whatever its code still does. */
  get over(): Promise<void> {
    return this.#over.promise;
  }

  /** `leftMs`: how much of its time is left. */
  ended(leftMs: number): void {
    const over = () => this.#over.resolve();
    if (this.stillRuns === undefined) {
      over();
      return;
    }
    const timer = setTimeout(over, Math.max(0, leftMs)).unref();
    this.stillRuns
      .catch(() => {})
      .then(() => {
        clearTimeout(timer);
        over();
      });
  }

  /** For whoever gets no answer of the code any more. Only "busy" says that nothing was begun. */
  get codeIfOver(): string {
    return this.mayHaveActed ? unknown : "system.busy";
  }

  get mayHaveActed(): boolean {
    return this.actions.length > 0 || this.#mayHaveActedOutside;
  }

  /**
   * Code that is no action begins, and may do something outside of the app, which nothing undoes. That counts until the
   * end of the request, however the code ends. It has no repeat key, so nobody is told to send the request again.
   */
  beginOutside(): void {
    this.#mayHaveActedOutside = true;
    this.everyActionHadKey = false;
  }

  async run<Answer extends ActionAnswer>(
    action: string,
    hasKey: boolean,
    begin: () => Promise<Answer>,
  ): Promise<Answer> {
    this.everyActionHadKey &&= hasKey;
    this.actions.push(action);
    let maySave = false;
    try {
      const answer = await begin();
      maySave = answer.ok || answer.code === unknown;
      return answer;
    } finally {
      if (!maySave) {
        this.actions.splice(this.actions.indexOf(action), 1);
      }
    }
  }

  /** Answers if nothing was sent yet. Otherwise it cuts the connection, so the other side sees that something is missing. */
  breakOff(): void {
    const { exchange } = this;
    this.isBrokenOff = true;
    this.#over.resolve();
    exchange.abort();
    if (exchange.hasBegun) {
      exchange.cut();
    } else if (!exchange.isCut) {
      this.failure = this.codeIfOver;
      const answer = problemOf(
        { code: this.codeIfOver },
        { request: this.number, everyActionHadKey: this.everyActionHadKey },
      );
      const headers = { ...answer.headers, ...this.headers };
      exchange.send({ ...answer, headers }).catch(() => exchange.cut());
    }
  }
}

export class RunningRequests {
  readonly #all = new Set<RunningRequest>();
  /**
   * Those within the limit, the oldest first, each with the moment when it began. By `performance.now`, so that nothing
   * changes if somebody sets the clock. To count the looks would be wrong: on a busy server each one comes late.
   */
  readonly #waiting = new Map<RunningRequest, number>();
  readonly #limits: Limits;
  #timer: NodeJS.Timeout | undefined;
  readonly #report: (entry: BrokenOff) => void;
  #isStopping = false;
  #empty: (() => void) | undefined;

  constructor(limits: Limits, report: (entry: BrokenOff) => void) {
    this.#limits = limits;
    this.#report = report;
  }

  /** `answer` has to finish when nothing more happens for the request. What it throws ends the connection. */
  begin(exchange: Exchange, answer: (request: RunningRequest) => Promise<void>): void {
    const request = new RunningRequest(exchange);
    if (this.#isStopping) {
      exchange.closeAfterAnswer();
    }
    this.#all.add(request);
    const began = performance.now();
    this.#waiting.set(request, began);
    this.#timer ??= setInterval(() => this.#endLate(), Math.ceil(this.#limits.answer / looks)).unref();
    const answered = answer(request).catch(() => {
      if (!request.isBrokenOff) {
        exchange.cut();
      }
    });
    void answered.then(() => request.ended(began + this.#limits.answer - performance.now()));
    Promise.all([exchange.closed, answered]).then(() => this.#end(request));
  }

  get count(): number {
    return this.#all.size;
  }

  /** From now on, each answer closes its connection. */
  stopping(): void {
    this.#isStopping = true;
    for (const request of this.#all) {
      request.exchange.closeAfterAnswer();
    }
  }

  isOn(socket: Socket): boolean {
    return [...this.#all].some(({ exchange }) => exchange.isOn(socket));
  }

  /** Fulfilled when none runs. One that was broken off does not count, whatever its code still does. */
  async none(): Promise<void> {
    if (this.#all.size > 0) {
      await new Promise<void>((resolve) => {
        this.#empty = resolve;
      });
    }
  }

  /** One whose answer was given to the connection as a whole is left alone. */
  breakOffAll(): void {
    this.#breakOff([...this.#all].filter(({ exchange }) => !exchange.isAnswered));
    for (const request of this.#all) {
      this.#end(request);
    }
  }

  #endLate(): void {
    const now = performance.now();
    for (const [request, began] of this.#waiting) {
      if (now - began < this.#limits.answer) {
        return; // All behind it began later.
      }
      this.#waitNoLonger(request);
      if (!request.exchange.hasBegun) {
        this.#breakOff([request]);
      }
    }
  }

  /** The last one takes the timer with it. */
  #waitNoLonger(request: RunningRequest): void {
    this.#waiting.delete(request);
    if (this.#waiting.size === 0) {
      clearInterval(this.#timer);
      this.#timer = undefined;
    }
  }

  #breakOff(requests: readonly RunningRequest[]): void {
    const actions = new Map<string, number>();
    for (const request of requests) {
      for (const action of new Set(request.actions)) {
        actions.set(action, (actions.get(action) ?? 0) + 1);
      }
      try {
        request.breakOff();
      } catch {
        request.exchange.cut(); // The others are broken off all the same.
      }
      this.#end(request);
    }
    if (requests.length > 0) {
      this.#report({ event: "server.broken_off", requests: requests.length, actions: Object.fromEntries(actions) });
    }
  }

  #end(request: RunningRequest): void {
    this.#waitNoLonger(request);
    this.#all.delete(request);
    if (this.#all.size === 0) {
      this.#empty?.();
    }
  }
}
