// How many records a list has, on all its pages together (RFC 27 rules 26 and 27).
import type { Page } from "@unpublished/contracts";
import type { Session } from "@unpublished/database";
import type { ReadQuestion } from "./read-question.ts";
import { countRows, type Listed } from "./statement.ts";

const mostCounted = 10_000;

/** With `capped`, one more than that is counted. It only says that there are more. */
export async function countOf(
  session: Session,
  listed: Omit<Listed, "offset">,
  how: NonNullable<ReadQuestion["count"]>,
): Promise<NonNullable<Page["count"]>> {
  if (how === "exact") {
    return { count: await countRows(session, listed), more: false };
  }
  const count = await countRows(session, listed, mostCounted + 1);
  return { count: Math.min(count, mostCounted), more: count > mostCounted };
}
