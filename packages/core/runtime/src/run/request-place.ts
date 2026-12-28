// The place that a request has among those in progress: from the moment in which its line is known until its answer is over
// and its code has ended (RFC 64 rules 18 to 21).
import { holdAnswer } from "@unpublished/database";
import type { Counts, InProgress, Refusal } from "./in-progress.ts";
import { isInRequest, perRequest } from "./request-context.ts";

/**
 * After the end of the answer. Code that waits longer for something else, such as a program that does not answer, would
 * otherwise fill the server with requests for which nobody waits any more.
 */
const longestMs = 30_000;

export interface RunsOn {
  /** Whose code it is, as the log names it. */
  readonly route?: string;
  readonly plugin?: string;
}

class RequestPlace {
  #place: InProgress | undefined;
  #refusal: Refusal | undefined;
  /** How many pieces of code run for it now. */
  #running = 0;
  /** The framework never answers a question of its code, because whoever asked has left. That counts as its end. */
  #isHeld = false;
  #isClosed = false;
  #late: NodeJS.Timeout | undefined;
  #tooLong: (() => void) | undefined;

  get refusal(): Refusal | undefined {
    return this.#refusal;
  }

  begin(counts: Counts, line: string): boolean {
    // After the end nothing begins any more, so nobody would ever give this place back.
    if (this.#place === undefined && !this.#isClosed) {
      const place = counts.begin(line);
      if (typeof place === "string") {
        this.#refusal = place;
        return false;
      }
      this.#place = place;
    }
    return true;
  }

  moveTo(line: string): void {
    this.#place?.moveTo(line);
  }

  becomeStream(): boolean {
    this.#refusal = this.#place?.becomeStream();
    return this.#refusal === undefined;
  }

  during<T>(code: () => Promise<T>, tooLong: () => void): Promise<T> {
    this.#running += 1;
    this.#tooLong = tooLong;
    const ended = () => {
      this.#running -= 1;
      this.#look();
    };
    try {
      return code().then(
        (value) => {
          ended();
          return value;
        },
        (error) => {
          ended();
          throw error;
        },
      );
    } catch (error) {
      ended();
      return Promise.reject(error);
    }
  }

  hold(): void {
    this.#isHeld = true;
    this.#look();
  }

  /** All of the answer was sent, or nobody waits for it any more. */
  close(): void {
    this.#isClosed = true;
    this.#look();
  }

  #look(): void {
    if (!this.#isClosed || this.#place === undefined) {
      return;
    }
    if (this.#running === 0 || this.#isHeld) {
      this.#end();
    } else {
      this.#late ??= setTimeout(() => {
        const tooLong = this.#tooLong;
        this.#end();
        tooLong?.();
      }, longestMs).unref();
    }
  }

  #end(): void {
    clearTimeout(this.#late);
    this.#place?.end();
    this.#tooLong = undefined; // It holds the whole request, which the garbage collector would find much later.
  }
}

const placeOfRequest = perRequest(() => {
  const place = new RequestPlace();
  return { place, end: async () => {} }; // It ends with its answer and its code, which can take longer.
});

/** `false`: there is no place. Whoever asks hears why by `refusedPlace`. A second call for one request changes nothing. */
export const beginInLine = (counts: Counts, line: string): boolean => placeOfRequest().place.begin(counts, line);

/** More is known of whoever asks. */
export function movePlaceTo(line: string): void {
  if (isInRequest()) {
    placeOfRequest().place.moveTo(line);
  }
}

/** Right before the first byte of a stream. `false`: there are too many, so nothing of it may be sent. */
export const beginStream = (): boolean => placeOfRequest().place.becomeStream();

export const refusedPlace = (): Refusal | undefined => (isInRequest() ? placeOfRequest().place.refusal : undefined);

/** Runs code of the app or of a plugin. `tooLong` is called if it still runs 30 seconds after the end of the answer. */
export const duringRequest = <T>(code: () => Promise<T>, tooLong: () => void): Promise<T> =>
  placeOfRequest().place.during(code, tooLong);

/** The code of this request waits for something that never comes, because whoever asked has left. So it needs no memory either. */
export function holdForGood(): void {
  placeOfRequest().place.hold();
  holdAnswer(0, Promise.resolve());
}

/** `closed` is fulfilled when nothing more is sent. */
export function closeWith(closed: Promise<void>): void {
  const { place } = placeOfRequest();
  void closed.then(() => place.close());
}
