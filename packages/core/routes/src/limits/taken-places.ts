// The limits that one request meets, and in which cases it gives its places in them back.
import { createHash } from "node:crypto";
import type { RequestLimit } from "./read-limit.ts";
import type { RequestCounts } from "./request-counts.ts";

/** With `sharedBy`, everybody of the company with this text has one count. Otherwise each caller has their own. */
export interface LimitedBy {
  /** Tells the count of one route or rule from all others. */
  readonly name: string;
  readonly limit: RequestLimit;
  readonly sharedBy?: string;
  /** It counts also if another limit refuses the request. */
  readonly isKept?: boolean;
}
export interface LimitedRequest {
  readonly counts: RequestCounts;
  readonly workspace: string | undefined;
  /** Who counts as one: a member, a token, or a sender where nobody is signed in. Throws if nobody can know it. */
  who(): string;
}

/** A key of any length must not fill the memory. */
const longest = 200;
const short = (text: string) => (text.length > longest ? createHash("sha256").update(text).digest("base64url") : text);

export class TakenPlaces {
  readonly #request: LimitedRequest;
  #toGiveBack: (() => void)[] = [];

  constructor(request: LimitedRequest) {
    this.#request = request;
  }

  /** Nothing if there was a place. Over the limit, it takes none and gives the seconds until the next one is free. */
  take({ name, limit, sharedBy, isKept = false }: LimitedBy): number | undefined {
    const { counts, workspace = "", who } = this.#request;
    const isShared = sharedBy !== undefined;
    // The company is in each key, so two of them never share a count, whatever the code gives.
    const key = JSON.stringify([name, workspace, isShared, short(isShared ? sharedBy : who())]);
    const counted = counts.count(key, limit);
    if (counted.giveBack !== undefined && !isKept) {
      this.#toGiveBack.push(counted.giveBack);
    }
    return counted.retryAfterSeconds;
  }

  /** From now on, those that are taken by now are never given back. */
  keep(): void {
    this.#toGiveBack = [];
  }

  /** For a request that a limit refuses: it counts nowhere, except in a place that is kept. */
  giveBack(): void {
    for (const giveBack of this.#toGiveBack) {
      giveBack();
    }
  }
}
