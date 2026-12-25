// The one form of a failure, whoever gives it: a document of RFC 9457 (RFC 36 rules 33, 34 and 36).
import { type EdgeAnswer, type Failure, fixOf } from "@unpublished/contracts";
import { statusOf } from "./status.ts";

/** Every answer has them. An edge can only say something else for `cache-control`. */
export const headersOfAll = { "x-content-type-options": "nosniff", "cache-control": "no-store" };

/** What is shown beside the code, the message and the `fix` of the table. A new property of a failure has to be decided here. */
const shown: Readonly<Record<Exclude<keyof Failure, "code" | "message" | "fix" | "retryAfterSeconds">, true>> = {
  fields: true,
  faults: true,
  more: true,
  current: true,
  missing: true,
  hook: true,
  action: true,
  limit: true,
};

const fewestSeconds = 1;

/** An answer of `http` itself. */
export interface OwnAnswer extends EdgeAnswer {
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
}

interface About {
  /** The number of the request. */
  readonly request: string;
  /** Each action that was begun in this request had a key. So the same request saves nothing twice. */
  readonly everyActionHadKey?: boolean;
}

/** Of a failure whose code a caller may not see, nothing is shown. */
export function problemOf(failure: Failure, { request, everyActionHadKey = false }: About): OwnAnswer {
  const { code, status, title, retry: canWorkLater } = statusOf(failure.code);
  const { message = title, ...others }: Failure = code === failure.code ? failure : { code };
  const retry = canWorkLater || (code === "system.outcome_unknown" && everyActionHadKey);
  const fix = fixOf(code); // Of the code that is shown, and never what somebody else wrote.
  const more = Object.entries(others).filter(([name]) => Object.hasOwn(shown, name));
  return {
    status,
    headers: {
      ...headersOfAll,
      "content-type": "application/problem+json",
      ...(status === 401 ? { "www-authenticate": "Bearer" } : {}),
      ...(retry && (status === 429 || status === 503)
        ? { "retry-after": String(failure.retryAfterSeconds ?? fewestSeconds) }
        : {}),
    },
    body: JSON.stringify({ title: message, status, code, fix, request, retry, ...Object.fromEntries(more) }),
  };
}
