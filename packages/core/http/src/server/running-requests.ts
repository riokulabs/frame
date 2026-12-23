// The requests that run now, and how one is broken off (RFC 36 rules 31, 38 and 41).
import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "node:net";
import type { ActionAnswer } from "@unpublished/contracts";
import { type Exchange, problemOf, transmit } from "../answer/answer.ts";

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
  /** For `closing` of the exchange. */
  readonly closing: number;
}

const unknown = "system.outcome_unknown";

export class RunningRequest {
  readonly number = randomBytes(16).toString("hex");
  readonly exchange: Exchange;
  /** What a page of another address needs to read the answer. */
  headers: Readonly<Record<string, string>> = {};
  everyActionHadKey = true;
  /** From then on, nothing more is sent or begun for it. */
  isBrokenOff = false;
  /** Those that succeeded, or have not ended. */
  readonly actions: string[] = [];
  readonly #gone = new AbortController();

  constructor(incoming: IncomingMessage, response: ServerResponse, closing: number) {
    this.exchange = { incoming, response, signal: this.#gone.signal, closing };
    response.once("close", () => {
      if (!response.writableFinished) {
        this.#gone.abort();
      }
    });
  }

  async run(action: string, hasKey: boolean, begin: () => Promise<ActionAnswer>): Promise<ActionAnswer> {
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

  /** So that the other side sends nothing more over this connection. */
  closeAfterAnswer(): void {
    const { response } = this.exchange;
    if (!response.headersSent) {
      response.setHeader("connection", "close");
    }
  }

  /** Answers if nothing was sent yet. Otherwise it cuts the connection, so the other side sees that something is missing. */
  breakOff(): void {
    const { response } = this.exchange;
    this.isBrokenOff = true;
    this.#gone.abort();
    if (response.headersSent) {
      response.destroy();
    } else if (!response.destroyed) {
      const code = this.actions.length > 0 ? unknown : "system.busy";
      const answer = problemOf({ code }, { request: this.number, everyActionHadKey: this.everyActionHadKey });
      const headers = { ...answer.headers, ...this.headers };
      transmit(this.exchange, { ...answer, headers }).catch(() => response.destroy());
    }
  }
}

export class RunningRequests {
  /** Each with the timer that breaks it off. */
  readonly #all = new Map<RunningRequest, NodeJS.Timeout>();
  readonly #limits: Limits;
  readonly #report: (entry: BrokenOff) => void;
  #isStopping = false;
  #empty: (() => void) | undefined;

  constructor(limits: Limits, report: (entry: BrokenOff) => void) {
    this.#limits = limits;
    this.#report = report;
  }

  /** `answer` has to finish when nothing more happens for the request. What it throws ends the connection. */
  begin(incoming: IncomingMessage, response: ServerResponse, answer: (request: RunningRequest) => Promise<void>): void {
    const request = new RunningRequest(incoming, response, this.#limits.closing);
    if (this.#isStopping) {
      request.closeAfterAnswer();
    }
    const timer = setTimeout(() => {
      if (!response.headersSent) {
        this.#breakOff([request]);
      }
    }, this.#limits.answer);
    this.#all.set(request, timer);
    const closed = new Promise<void>((resolve) => response.once("close", resolve));
    const answered = answer(request).catch(() => {
      if (!request.isBrokenOff) {
        response.destroy();
      }
    });
    Promise.all([closed, answered]).then(() => this.#end(request));
  }

  /** From now on, each answer closes its connection. */
  stopping(): void {
    this.#isStopping = true;
    for (const request of this.#all.keys()) {
      request.closeAfterAnswer();
    }
  }

  isOn(socket: Socket): boolean {
    return [...this.#all.keys()].some(({ exchange }) => exchange.incoming.socket === socket);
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
    this.#breakOff([...this.#all.keys()].filter(({ exchange }) => !exchange.response.writableEnded));
    for (const request of this.#all.keys()) {
      this.#end(request);
    }
  }

  #breakOff(requests: readonly RunningRequest[]): void {
    const actions = new Map<string, number>();
    for (const request of requests) {
      for (const action of new Set(request.actions)) {
        actions.set(action, (actions.get(action) ?? 0) + 1);
      }
      request.breakOff();
      this.#end(request);
    }
    if (requests.length > 0) {
      this.#report({ event: "server.broken_off", requests: requests.length, actions: Object.fromEntries(actions) });
    }
  }

  #end(request: RunningRequest): void {
    clearTimeout(this.#all.get(request));
    this.#all.delete(request);
    if (this.#all.size === 0) {
      this.#empty?.();
    }
  }
}
