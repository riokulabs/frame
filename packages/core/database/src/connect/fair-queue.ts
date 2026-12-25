// Who gets the next free connection, when several companies want more than there are (RFC 64 rules 7 to 9). Each has a
// queue of its own, and they take turns. Nothing here waits or knows a connection.

/** Which queue somebody stands in. `isFurther`: they had a connection before, so work that has begun is finished first. */
export interface Place {
  readonly queue: string;
  readonly isFurther?: boolean;
}

/** For this long, a queue that asked for something counts as one of those that share. */
const sharingMs = 60_000;

interface Queue<Waiter> {
  /** Those with a connection before come first. */
  readonly further: Set<Waiter>;
  readonly others: Set<Waiter>;
  /** How many connections it has now. */
  holds: number;
  /** Rises with each turn, over all queues. */
  lastTurn: number;
  askedAt: number;
}

export interface FairQueue<Waiter> {
  add(waiter: Waiter, place: Place): void;
  /** Whoever gives up. Nothing happens if it has had its turn. */
  remove(waiter: Waiter, place: Place): void;
  /** Whether a free connection would go to somebody. It can stay free although some wait. */
  hasNext(): boolean;
  /** Takes out whoever gets it, and counts it for their queue. */
  next(): Waiter | undefined;
  /** A connection of this queue is free again, or gone. */
  release(queue: string): void;
  /** How many would get a connection if there were more. */
  wanted(): number;
  /** Takes out everybody who waits. */
  clear(): readonly Waiter[];
}

export function fairQueue<Waiter>(max: number, now: () => number = () => performance.now()): FairQueue<Waiter> {
  /** The last fifth is for queues that have none. */
  const open = Math.floor((max * 4) / 5);
  const queues = new Map<string, Queue<Waiter>>();
  const withWaiters = new Set<Queue<Waiter>>();
  let inUse = 0;
  let turns = 0;
  /** The queue that asked last, and the last one before it that is another one. */
  let [last, before]: (Queue<Waiter> | undefined)[] = [];

  const sizeOf = ({ further, others }: Queue<Waiter>) => further.size + others.size;
  const isShared = (queue: Queue<Waiter>) => {
    const other = last === queue ? before : last;
    return other !== undefined && now() - other.askedAt < sharingMs;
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
      ...{ further: new Set<Waiter>(), others: new Set<Waiter>(), holds: 0, lastTurn: 0 },
      ...{ askedAt: 0 },
    };
    queues.delete(name);
    queues.set(name, queue);
    queue.askedAt = now();
    if (last !== queue) {
      [last, before] = [queue, last];
    }
    forgetOld();
    return queue;
  };
  const changed = (queue: Queue<Waiter>) => {
    if (sizeOf(queue) === 0) {
      withWaiters.delete(queue);
    } else {
      withWaiters.add(queue);
    }
  };
  /** The one with the fewest connections, and of two the one whose last turn is longer ago. */
  const nextQueue = () => {
    let best: Queue<Waiter> | undefined;
    for (const queue of withWaiters) {
      const isBefore =
        best === undefined ||
        queue.holds < best.holds ||
        (queue.holds === best.holds && queue.lastTurn < best.lastTurn);
      if (isBefore && mayHave(queue)) {
        best = queue;
      }
    }
    return best;
  };

  return {
    add(waiter, { queue: name, isFurther = false }) {
      const queue = asking(name);
      (isFurther ? queue.further : queue.others).add(waiter);
      changed(queue);
    },
    remove(waiter, { queue: name }) {
      const queue = queues.get(name);
      if (queue !== undefined && (queue.further.delete(waiter) || queue.others.delete(waiter))) {
        changed(queue);
      }
    },
    hasNext: () => nextQueue() !== undefined,
    next() {
      const queue = nextQueue();
      if (queue === undefined) {
        return undefined;
      }
      const from = queue.further.size > 0 ? queue.further : queue.others;
      const [waiter] = from;
      from.delete(waiter as Waiter);
      turns += 1;
      queue.lastTurn = turns;
      queue.holds += 1;
      inUse += 1;
      changed(queue);
      return waiter;
    },
    release(name) {
      const queue = queues.get(name);
      if (queue !== undefined) {
        queue.holds -= 1;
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
      const all = [...withWaiters].flatMap(({ further, others }) => [...further, ...others]);
      for (const queue of withWaiters) {
        queue.further.clear();
        queue.others.clear();
        changed(queue);
      }
      return all;
    },
  };
}
