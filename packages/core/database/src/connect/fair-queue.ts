// Who gets the next free connection, when several companies want more than there are (RFC 64 rules 7 to 9 and 13 to 15). Each has a
// queue of its own, and they take turns. In each, changing and reading share the connections. Nothing here waits or knows a connection.
import { Crowd, Evenness } from "./crowd.ts";
import { otherKind, WaitingLine, type WorkKind } from "./waiting-line.ts";

/** Which queue somebody stands in. `isFurther`: they had a connection before, so work that has begun is finished first. */
export interface Place {
  readonly queue: string;
  readonly isFurther?: boolean;
  /** Work for later. It waits behind the requests of its company, also once it had a connection. */
  readonly isJob?: boolean;
  /** It needs the connection for a transaction that can write. */
  readonly isChange?: boolean;
  /** For how long the request has waited for something else before. It is part of the time after which it is refused. */
  readonly waitedMs?: number;
  /** Called when it got no connection in its time, although the database answers. */
  readonly onRefused?: (refused: Refused) => void;
}

export interface Refused {
  /** It waited only for a short time, because so many wait. */
  readonly isShort: boolean;
  /** It is the fault of its own workspace, and not of all together. */
  readonly takesTooMuch: boolean;
}

/** Every other queue is that of a workspace, with its ID as the name. */
export const strangers = "strangers";
export const newSignIns = "new sign-ins";
/** For what the app does by itself, such as at its start. It takes turns like the others, and nobody has to share with it. */
export const ownWork: Place = { queue: "" };

/** For this long, a workspace that asked for something counts as one of those that share. */
const sharingMs = 60_000;

const visitors: readonly string[] = [strangers, newSignIns];

/** While a job waits, so many requests of its company go before it. The next turn is for the job, so it never stands still. */
const requestsBeforeJob = 9;

interface Queue<Waiter> {
  /** Those with a connection before come first. */
  readonly further: WaitingLine<Waiter>;
  readonly others: WaitingLine<Waiter>;
  readonly jobs: WaitingLine<Waiter>;
  /** How many turns went to requests while a job waited. */
  passedJobs: number;
  /** How many connections it has now. */
  holds: number;
  /** How many of these are for a change. */
  changes: number;
  /** Rises with each turn, over all queues. */
  lastTurn: number;
  askedAt: number;
  /** Of changes and of reading, because the two wait for connections of their own while both wait. */
  readonly crowds: Readonly<Record<WorkKind, Crowd>>;
}

export interface FairQueue<Waiter> {
  /** Whether whoever comes now waits only for a short time, because so many wait that they would hardly get a connection. */
  isCrowded(place: Place): boolean;
  /** Whether it is this queue that asks too much, and not all together. It is said to a workspace alone. */
  takesTooMuch(queue: string): boolean;
  add(waiter: Waiter, place: Place): void;
  /** Whoever gives up. Nothing happens if it has had its turn. */
  remove(waiter: Waiter, place: Place): void;
  /** Whether a free connection would go to somebody. It can stay free although some wait. */
  hasNext(): boolean;
  /** Takes out whoever gets it, and counts it for their queue. */
  next(): Waiter | undefined;
  /** The connection of whoever stood in this place is free again, or gone. */
  release(place: Place): void;
  /** How many would get a connection if there were more. */
  wanted(): number;
  /** Takes out everybody who waits. */
  clear(): readonly Waiter[];
}

/** The one with the fewest connections, and of two the one whose last turn is longer ago. */
function firstOf<Waiter>(queues: readonly Queue<Waiter>[]): Queue<Waiter> | undefined {
  let best = queues[0];
  for (const queue of queues) {
    if (
      best === undefined ||
      queue.holds < best.holds ||
      (queue.holds === best.holds && queue.lastTurn < best.lastTurn)
    ) {
      best = queue;
    }
  }
  return best;
}

const kindOf = ({ isChange = false }: Place): WorkKind => (isChange ? "change" : "read");
const isWorkspace = (name: string) => name !== ownWork.queue && !visitors.includes(name);

export function fairQueue<Waiter>(max: number, now: () => number = () => performance.now()): FairQueue<Waiter> {
  /** The last fifth is for queues that have none. */
  const open = Math.floor((max * 4) / 5);
  const queues = new Map<string, Queue<Waiter>>();
  const withWaiters = new Set<Queue<Waiter>>();
  let inUse = 0;
  let turns = 0;
  /** The workspace that asked last, and the last one before it that is another one. */
  let [last, before]: (Queue<Waiter> | undefined)[] = [];

  const requestsIn = ({ further, others }: Queue<Waiter>) => further.size + others.size;
  const requestsOf = ({ further, others }: Queue<Waiter>, kind: WorkKind) => further.sizeOf(kind) + others.sizeOf(kind);
  const sizeOf = (queue: Queue<Waiter>) => requestsIn(queue) + queue.jobs.size;
  /** Somebody comes nearly every minute. If that counted for as long, a workspace that is alone would never get all. */
  const isAtWork = (name: string, but: Queue<Waiter>) => {
    const queue = queues.get(name);
    return queue !== undefined && queue !== but && (queue.holds > 0 || sizeOf(queue) > 0);
  };
  const hasOtherWorkspace = (queue: Queue<Waiter>) => {
    const other = last === queue ? before : last;
    return other !== undefined && now() - other.askedAt < sharingMs;
  };
  const isShared = (queue: Queue<Waiter>) => {
    return hasOtherWorkspace(queue) || visitors.some((name) => isAtWork(name, queue));
  };
  const mayHave = (queue: Queue<Waiter>) => queue.holds === 0 || inUse < open || !isShared(queue);

  const forgetOld = () => {
    for (const [name, queue] of queues) {
      if (now() - queue.askedAt < sharingMs) {
        return; // They stand in the order in which they asked.
      }
      if (queue.holds === 0 && sizeOf(queue) === 0) {
        queues.delete(name);
      }
    }
  };
  const asking = (name: string): Queue<Waiter> => {
    const queue = queues.get(name) ?? {
      ...{ further: new WaitingLine<Waiter>(), others: new WaitingLine<Waiter>(), jobs: new WaitingLine<Waiter>() },
      ...{ passedJobs: 0, holds: 0, changes: 0, lastTurn: 0, askedAt: 0 },
      crowds: { change: new Crowd(), read: new Crowd() },
    };
    queues.delete(name);
    queues.set(name, queue);
    queue.askedAt = now();
    if (last !== queue && isWorkspace(name)) {
      [last, before] = [queue, last];
    }
    forgetOld();
    return queue;
  };
  const evenness = new Evenness(now());
  const changed = (queue: Queue<Waiter>) => {
    for (const kind of ["change", "read"] as const) {
      queue.crowds[kind].waiting(requestsOf(queue, kind), now()); // A job makes no request wait shorter.
    }
    if (sizeOf(queue) === 0) {
      withWaiters.delete(queue);
    } else {
      withWaiters.add(queue);
    }
  };
  const nextQueue = () => firstOf([...withWaiters].filter(mayHave));
  /** From which list of this queue the next one comes. */
  const listOfNext = (queue: Queue<Waiter>) => {
    const { further, others, jobs } = queue;
    if (jobs.size > 0 && (requestsIn(queue) === 0 || queue.passedJobs >= requestsBeforeJob)) {
      return jobs;
    }
    return further.size > 0 ? further : others;
  };
  /** Whether one connection more would give this kind more than half of what the queue then has, rounded up. */
  const hasHalf = ({ holds, changes }: Queue<Waiter>, kind: WorkKind) =>
    (kind === "change" ? changes : holds - changes) + 1 > Math.ceil((holds + 1) / 2);
  /**
   * Who comes next. If their kind has its half already, it is the first of the other kind, if one waits. A job counts for that only
   * when it is the turn of a job: otherwise the people of a company would wait behind its own import.
   */
  const nextIn = (queue: Queue<Waiter>) => {
    const list = listOfNext(queue);
    const kind = list.firstKind() ?? "read";
    if (hasHalf(queue, kind)) {
      const other = otherKind[kind];
      const instead = [list, queue.further, queue.others].find((one) => one.sizeOf(other) > 0);
      if (instead !== undefined) {
        return { list: instead, kind: other };
      }
    }
    return { list, kind };
  };

  return {
    isCrowded(place) {
      const { queue: name, isFurther = false, isJob = false } = place;
      const [queue, kind] = [queues.get(name), kindOf(place)];
      const isIt = queue?.crowds[kind].isCrowded(requestsOf(queue, kind), now(), evenness.holds(now())) ?? false;
      return isIt && !isFurther && !isJob; // Work that has begun has its time, and a job can wait.
    },
    takesTooMuch(name) {
      const queue = queues.get(name);
      if (queue === undefined || !isWorkspace(name) || !hasOtherWorkspace(queue)) {
        return false;
      }
      const isAhead = [...withWaiters].some((other) => other !== queue && queue.holds > other.holds);
      return queue.holds >= max / 2 || isAhead;
    },
    add(waiter, place) {
      const { queue: name, isFurther = false, isJob = false } = place;
      const queue = asking(name);
      const ofRequests = isFurther ? queue.further : queue.others;
      (isJob ? queue.jobs : ofRequests).add(waiter, kindOf(place));
      changed(queue);
    },
    remove(waiter, { queue: name }) {
      const queue = queues.get(name);
      if (queue === undefined) {
        return;
      }
      const { further, others, jobs } = queue;
      if ([further, others, jobs].some((list) => list.delete(waiter))) {
        changed(queue);
      }
    },
    hasNext: () => nextQueue() !== undefined,
    next() {
      const queue = nextQueue();
      if (queue === undefined) {
        return undefined;
      }
      const { list, kind } = nextIn(queue);
      const isJob = list === queue.jobs;
      if (isJob) {
        queue.passedJobs = 0;
      } else {
        queue.passedJobs += queue.jobs.size > 0 ? 1 : 0;
        queue.crowds[kind].turn(now());
      }
      const waiter = list.first(kind);
      list.delete(waiter as Waiter);
      turns += 1;
      queue.lastTurn = turns;
      queue.holds += 1;
      queue.changes += kind === "change" ? 1 : 0;
      evenness.turn(now());
      inUse += 1;
      changed(queue);
      return waiter;
    },
    release(place) {
      const queue = queues.get(place.queue);
      if (queue !== undefined) {
        queue.holds -= 1;
        queue.changes -= kindOf(place) === "change" ? 1 : 0;
        inUse -= 1;
      }
    },
    wanted() {
      let [free, bound] = [0, 0];
      for (const queue of withWaiters) {
        const size = sizeOf(queue);
        // Its first one gets any connection, and those behind it only what is open to all.
        const isFree = isShared(queue) ? Math.min(size, queue.holds === 0 ? 1 : 0) : size;
        free += isFree;
        bound += size - isFree;
      }
      return free + Math.min(bound, Math.max(0, open - inUse - free));
    },
    clear() {
      const all = [...withWaiters].flatMap(({ further, others, jobs }) =>
        [further, others, jobs].flatMap((one) => one.all()),
      );
      for (const queue of withWaiters) {
        queue.further.clear();
        queue.others.clear();
        queue.jobs.clear();
        changed(queue);
      }
      return all;
    },
  };
}
