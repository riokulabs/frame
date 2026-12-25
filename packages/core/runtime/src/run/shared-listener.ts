// The listener for rejected promises in a program that is not ours (RFC 11 rule 54). Several copies of the framework can run
// in it, also of different versions, and together they have one.
import { takeHandled, takeRejected } from "./request-context.ts";

/** How a copy knows its own requests. Whoever changes this form gives the list another number. */
interface Copy {
  /** `false`: the promise belongs to none of its requests. */
  readonly rejected: (error: unknown, promise: Promise<unknown>) => boolean;
  readonly handled: (promise: Promise<unknown>) => void;
}
const place = Symbol.for("frame.requests.1");
const shared = globalThis as { [place]?: Copy[] };
const own: Copy = { rejected: takeRejected, handled: takeHandled };

/** It stays for ever: code of a request can still go on when its app is closed. */
export function listenForRequests(): void {
  const copies = shared[place] ?? [];
  if (shared[place] === undefined) {
    shared[place] = copies;
    process.on("unhandledRejection", (error, promise) => {
      const isTaken = copies.some(({ rejected }) => rejected(error, promise));
      if (!isTaken && process.listenerCount("unhandledRejection") === 1) {
        throw error; // As Node.js itself does it when nobody listens.
      }
    });
    process.on("rejectionHandled", (promise) => {
      for (const { handled } of copies) {
        handled(promise);
      }
    });
  }
  if (!copies.includes(own)) {
    copies.push(own);
  }
}
