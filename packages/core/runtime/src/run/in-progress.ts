// How many requests a server has in progress, and for whom (RFC 64 rules 18 to 20). It protects the memory: nobody can
// fill the server for all others, also with requests that need no database. Nothing here waits.
import { newSignIns, strangers } from "@unpublished/database";

/** `full`: all together have too many. `share`: its own workspace has too many, beside others. */
export type Refusal = "full" | "share";

/** One place. Each function can be called after the end too, and does nothing then. */
export interface InProgress {
  /** More is known of whoever asks. The work has begun, so it is not checked again. */
  moveTo(line: string): void;
  /** Right before the first byte of an answer that is a stream. It then counts there, and no longer as a request. */
  becomeStream(): Refusal | undefined;
  end(): void;
}
export interface Counts {
  /** Call it as soon as the line is known. */
  begin(line: string): InProgress | Refusal;
}

/** With fewer, a line gets in although the server is full, so nobody is shut out because another one was first. */
const fewOfOne = 20;
/** For how long a workspace counts as another one that needs the server too. */
const sharingMs = 60_000;
/** Streams last long, and need little while nothing is sent. */
const streamsForEach = 10;

const isWorkspace = (line: string) => line !== strangers && line !== newSignIns;

/** Requests or streams: each has numbers of its own. */
class Places {
  readonly #most: number;
  readonly #ofLine = new Map<string, number>();
  #all = 0;

  constructor(most: number) {
    this.#most = most;
  }

  /** `isShared`: another workspace has asked for something not long ago. */
  refusal(line: string, isShared: boolean): Refusal | undefined {
    const own = this.#ofLine.get(line) ?? 0;
    if (isShared && own >= Math.floor(this.#most / 2)) {
      return isWorkspace(line) ? "share" : "full";
    }
    const most = own < fewOfOne ? Math.floor(this.#most * 1.1) : this.#most;
    return this.#all >= most ? "full" : undefined;
  }

  add(line: string): void {
    this.#ofLine.set(line, (this.#ofLine.get(line) ?? 0) + 1);
    this.#all += 1;
  }

  take(line: string): void {
    const own = (this.#ofLine.get(line) ?? 0) - 1;
    if (own > 0) {
      this.#ofLine.set(line, own);
    } else {
      this.#ofLine.delete(line);
    }
    this.#all -= 1;
  }
}

/** `most` is `core.requestsAtOnce`. */
export function countRequests(most: number, now: () => number = () => performance.now()): Counts {
  const requests = new Places(most);
  const streams = new Places(most * streamsForEach);
  /** The workspace that asked last, and the last one before it that is another one. */
  let [last, before]: ({ readonly line: string; at: number } | undefined)[] = [];

  const asked = (line: string) => {
    if (!isWorkspace(line)) {
      return;
    }
    if (last?.line === line) {
      last.at = now();
    } else {
      [last, before] = [{ line, at: now() }, last];
    }
  };
  const isShared = (line: string) => {
    const other = last?.line === line ? before : last;
    return other !== undefined && now() - other.at < sharingMs;
  };

  return {
    begin(first) {
      asked(first);
      const refusal = requests.refusal(first, isShared(first));
      if (refusal !== undefined) {
        return refusal;
      }
      let line = first;
      let places: Places | undefined = requests;
      places.add(line);
      const change = (next: Places | undefined, to: string) => {
        places?.take(line);
        next?.add(to);
        [places, line] = [next, to];
      };
      return {
        moveTo(to) {
          if (places !== undefined && to !== line) {
            asked(to);
            change(places, to);
          }
        },
        becomeStream() {
          if (places !== requests) {
            return undefined;
          }
          const full = streams.refusal(line, isShared(line));
          if (full === undefined) {
            change(streams, line);
          }
          return full;
        },
        end: () => change(undefined, line),
      };
    },
  };
}
