// How much is given out at a moment that somebody asks for (RFC 40 rules 16, 19 and 20). It counts moments and not sums: until
// ten o'clock and from ten o'clock on are never at once.
import type { TakenTime } from "./taken-by.ts";

/** A record that the action changes, with what it took before and what it takes now. All of it is counted together. */
export interface Asking {
  readonly before: readonly TakenTime[];
  readonly now: readonly TakenTime[];
  /** Of a restored record: it does not ask for what is over by then. */
  readonly restoredAt?: string;
}
/** What begins or ends at a moment. */
interface Edge {
  readonly at: number;
  /** How much more is given out from here on. */
  readonly given: number;
  readonly by?: Asking;
  /** How much more this one takes from here on than before the action. */
  readonly more: number;
}

/**
 * The most that is given out at a moment at which one of `changed` takes more than before. 0 if none does: whoever takes no more
 * than before is never refused, also while too much is given out. `others` is what all other records take.
 */
export function mostAtOnce(others: readonly TakenTime[], changed: readonly Asking[]): number {
  const edges = [
    ...others.flatMap((time) => edgesOf(time, { given: 1, more: 0 })),
    ...changed.flatMap((by) => [
      ...by.before.flatMap((time) => edgesOf(time, { by, given: 0, more: -1 })),
      ...by.now.flatMap((time) => edgesOf(time, { by, given: 1, more: 1 })),
      // Nothing begins or ends here, but from here on it asks.
      ...(by.restoredAt === undefined ? [] : [{ by, at: Date.parse(by.restoredAt), given: 0, more: 0 }]),
    ]),
  ].toSorted((a, b) => a.at - b.at);
  const more = new Map<Asking | undefined, number>();
  let [given, most] = [0, 0];
  // All of one moment first: where one ends and the next one begins, they never meet.
  for (const [at, together] of Map.groupBy(edges, (edge) => edge.at)) {
    for (const edge of together) {
      given += edge.given;
      more.set(edge.by, (more.get(edge.by) ?? 0) + edge.more);
    }
    const isAsked = changed.some((by) => {
      const isOver = by.restoredAt !== undefined && at < Date.parse(by.restoredAt);
      return !isOver && (more.get(by) ?? 0) > 0;
    });
    most = isAsked ? Math.max(most, given) : most;
  }
  return most;
}

function edgesOf({ startsAt, endsAt }: TakenTime, about: Omit<Edge, "at">): readonly Edge[] {
  const at = startsAt === undefined ? Number.NEGATIVE_INFINITY : Date.parse(startsAt);
  const end = { ...about, given: -about.given, more: -about.more };
  return [{ ...about, at }, ...(endsAt === undefined ? [] : [{ ...end, at: Date.parse(endsAt) }])];
}
