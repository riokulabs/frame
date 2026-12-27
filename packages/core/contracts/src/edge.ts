// What a plugin gets and gives when it answers requests over HTTP (RFC 36, "Tables and types").
import type { Actions } from "./action.ts";
import type { ActionAnswer, ActionFailure } from "./answer.ts";
import type { PluginContext } from "./capabilities.ts";
import type { FoundRecord, HistoryOptions, HistoryPage, Page } from "./data/data.ts";
import type { Described } from "./described.ts";

export interface EdgeRequest {
  readonly method: string;
  /** The parts behind the address of the edge. */
  readonly path: readonly string[];
  readonly query: readonly (readonly [name: string, value: string])[];
  /** The names are in lowercase. */
  readonly headers: Readonly<Record<string, string>>;
  /** Aborted when the other side is gone, or the request is broken off. */
  readonly signal: AbortSignal;
  /** Like `bytes`, it rejects with an error that needs no `catch`: the answer then has its code. */
  json(): Promise<unknown>;
  bytes(): Promise<Uint8Array>;
}

export interface EdgeAnswer {
  readonly status: number;
  readonly headers?: Readonly<Record<string, string | readonly string[]>>;
  readonly body?: string | Uint8Array | AsyncIterable<Uint8Array>;
  /** One of the patterns that `describe` gave, for the numbers of the app. */
  readonly route?: string;
}

/** The number of the request is not in it, because `http` knows that itself. */
export type Failure = Pick<ActionFailure, "code"> &
  Partial<Omit<ActionFailure, "ok" | "code" | "request">> & {
    /** With `limit.exceeded`: when the same request can pass. It is said in the header `Retry-After`. */
    readonly retryAfterSeconds?: number;
    /** With `limit.exceeded`: which limit, by the name of its setting. */
    readonly limit?: string;
  };

/** For one request. Whoever asks and the workspace are fixed, and the edge does not see them. */
export interface EdgeContext extends PluginContext {
  readonly actions: Actions;
  /** The same as `describe` got. */
  readonly described: Described;
  /** `key` makes a repeat safe. */
  run(action: string, input: unknown, key?: string): Promise<ActionAnswer>;
  /** Finds what whoever asks may read (RFC 27). A `Question` in any other form is refused. */
  find(question: unknown): Promise<Page>;
  /**
   * One record, or nothing if it is not there for whoever asks. `collection` is its whole name. In contrast to `find`, a field
   * with several links has the IDs that they may read. `options` can be in any form, and a wrong one is refused.
   */
  get(collection: string, id: string, options?: { readonly [name: string]: unknown }): Promise<FoundRecord | undefined>;
  /**
   * Who changed this record and when, as far as whoever asks may read it (RFC 25). `collection` is its whole name. It fails
   * with `data.not_found` for one that is not there for them, and with `access.denied` if they may read it only as it is now.
   */
  history(collection: string, id: string, options?: HistoryOptions): Promise<HistoryPage>;
  /**
   * The path from the root to an address of this edge, with `/w/<name>` in front if the request had it. `parts` stand
   * behind the address of the edge, not encoded, and `query` behind the `?`, encoded. It throws for one that no request can have.
   */
  linkTo(parts: readonly string[], query?: string): string;
  /** For an error of `find`, `history`, `json` or `bytes`. Undefined for any other, and for a fault: whoever asks hears nothing of it. */
  failureOf(error: unknown): Failure | undefined;
  /** The answer that all edges give to this failure. */
  failed(failure: Failure): EdgeAnswer;
}
