// Which line of the app asked another server. An error of `fetch` does not say it: Node.js makes it later, where no line of
// the app stands in the stack any more. But it tells of each request when that begins and when it fails.
import { subscribe } from "node:diagnostics_channel";
import type { ShownError } from "@unpublished/contracts";

type Unreached = NonNullable<ShownError["unreached"]>;

/** The codes of Node.js and of its `fetch`. Any other says nothing that is sure. */
const reasons: ReadonlyMap<unknown, Unreached> = new Map([
  ["ECONNREFUSED", "refused"],
  ["ENOTFOUND", "unknown_name"],
  ["EAI_AGAIN", "unknown_name"],
  ["EHOSTUNREACH", "no_way"],
  ["ENETUNREACH", "no_way"],
  ["ETIMEDOUT", "no_answer"],
  ["UND_ERR_CONNECT_TIMEOUT", "no_answer"],
  ["UND_ERR_HEADERS_TIMEOUT", "no_answer"],
  ["UND_ERR_BODY_TIMEOUT", "no_answer"],
  ["ECONNRESET", "broken_off"],
  ["EPIPE", "broken_off"],
  ["UND_ERR_SOCKET", "broken_off"],
]);

/** Enough for the lines of Node.js and those of the app before them. */
const mostLines = 50;

/** By the request, and by the error with which it failed. Both go when nobody has them any more. */
const calls = new WeakMap<object, Error>();
const failed = new WeakMap<object, Error[]>();
/** One signal can end very many calls with the same error. */
const mostCalls = 10;
let isNoting = false;

function here(): Error {
  const { stackTraceLimit } = Error;
  Error.stackTraceLimit = mostLines;
  const call = new Error("asked");
  Error.stackTraceLimit = stackTraceLimit;
  return call;
}
const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

/** From then on, for the whole process. A second call changes nothing. */
export function noteCallsOutside(): void {
  if (isNoting) {
    return;
  }
  isNoting = true;
  subscribe("undici:request:create", (message) => {
    const { request } = message as { readonly request?: unknown };
    if (isObject(request)) {
      calls.set(request, here());
    }
  });
  subscribe("undici:request:error", (message) => {
    const { request, error } = message as { readonly request?: unknown; readonly error?: unknown };
    const call = isObject(request) ? calls.get(request) : undefined;
    if (call !== undefined && isObject(error)) {
      const others = failed.get(error) ?? [];
      if (others.length < mostCalls) {
        failed.set(error, [...others, call]);
      }
    }
  });
}

/** Their stacks are those of the lines that asked. None, if the error is of no request. */
export const callsThatFailed = (error: Error): readonly Error[] => failed.get(error) ?? [];

/** Only its own property, and without running a getter: code of a plugin can put anything there. */
export function whyUnreached(error: Error): Unreached | undefined {
  const reason = reasons.get(Object.getOwnPropertyDescriptor(error, "code")?.value);
  return failed.has(error) && isTimeout(error) ? "no_answer" : reason;
}

const nameOfException = Object.getOwnPropertyDescriptor(DOMException.prototype, "name")?.get;
function isTimeout(error: Error): boolean {
  try {
    return nameOfException?.call(error) === "TimeoutError";
  } catch {
    return false; // It is none.
  }
}
