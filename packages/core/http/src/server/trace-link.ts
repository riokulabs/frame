// The number that another program gave its own work, from the header `traceparent` of the W3C. Anybody can make one up, so it is
// only pointed to: it is never the number of a request here.
import type { TraceLink } from "@unpublished/contracts";

const form = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/u;
const isNone = (digits: string) => /^0+$/u.test(digits);

/** Nothing for a header that is not there, stands there twice or has another form. */
export function traceLinkIn(rawHeaders: readonly string[]): TraceLink | undefined {
  const found = rawHeaders.filter(
    (_, index) => index % 2 === 1 && rawHeaders[index - 1]?.toLowerCase() === "traceparent",
  );
  const [, trace = "", part = ""] = (found.length === 1 && form.exec(found[0] ?? "")) || [];
  return isNone(trace) || isNone(part) || trace === "" ? undefined : { trace, part };
}
