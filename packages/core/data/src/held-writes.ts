// Keeps back what is to be written, so that it goes to the database together with the history, in one message (RFC 24 rules 62 to 68).
import { DatabaseError, type Session } from "@unpublished/database";

export interface Write {
  readonly into: string;
  readonly query: Parameters<Session["run"]>[0];
  /** What stands in it, for its size. */
  readonly values?: unknown;
  /**
   * Hears how many rows there were, after all that went with it. What it still has to send goes through this session: the one that holds
   * waits until this has ended.
   */
  readonly onCount?: (count: number, session: Session) => Promise<void> | void;
  /** Gives what the caller hears if this one is refused. */
  readonly onRefusal?: (error: DatabaseError) => unknown;
}
/** Writes this, now or together with others. */
export type Put = (write: Write) => Promise<void>;

/**
 * The session of one try. What is held goes to the server before anything else that this session sends. So whoever reads sees it, no
 * later change of the same record overtakes it, and what points to a new record never comes before it.
 */
export interface HoldingSession extends Session {
  readonly hold: Put;
  /** Writes what is held now. */
  settle(): Promise<void>;
}

/** In characters. MariaDB takes 16 MB in one message, and a character is 4 bytes at most. */
const mostText = 1_000_000;

export const atOnce =
  (session: Session): Put =>
  (write) =>
    send(session, [write]);

/** The same one, if it holds already: all of one try stand behind each other. */
export function holdingOver(session: Session | HoldingSession): HoldingSession {
  if ("hold" in session) {
    return session;
  }
  const held: Write[] = [];
  let sending: Promise<void> | undefined;
  const settle = (): Promise<void> => {
    if (held.length > 0) {
      const writes = held.splice(0);
      const own = (sending ?? Promise.resolve()).then(() => sendAll(session, writes));
      sending = own;
      // After a refusal it stays, so that nothing else is sent and nothing is saved.
      own.then(
        () => {
          sending = sending === own ? undefined : sending;
        },
        () => {},
      );
    }
    return sending ?? Promise.resolve();
  };
  const behindThem = <Answer>(ask: () => Promise<Answer>): Promise<Answer> =>
    held.length === 0 && sending === undefined ? ask() : settle().then(ask);
  /** Each by its name: a new way to send something must not go past what is held. */
  const over = (one: Session): Session => ({
    ...{ workspaceId: one.workspaceId, isInCluster: one.isInCluster, build: one.build },
    ...{ emptyLowest: one.emptyLowest, jsonSize: one.jsonSize, listOf: one.listOf },
    rows: (query, shape) => behindThem(() => one.rows(query, shape)),
    prepared(question) {
      const ready = one.prepared(question);
      return { ...ready, rows: (index, given, shape) => behindThem(() => ready.rows(index, given, shape)) };
    },
    run: (query) => behindThem(() => one.run(query)),
    runAll: (writes) => behindThem(() => one.runAll(writes)),
    lock: (table, ids, version) => behindThem(() => one.lock(table, ids, version)),
    lockRow: (table, id, shape, version) => behindThem(() => one.lockRow(table, id, shape, version)),
    claim: (table, row) => behindThem(() => one.claim(table, row)),
    now: () => behindThem(() => one.now()),
    tokenKeys: () => behindThem(() => one.tokenKeys()),
    whole: (table, ids, shape) => behindThem(() => one.whole(table, ids, shape)),
    within: (allMs) => over(one.within(allMs)),
  });
  return {
    ...over(session),
    async hold(write) {
      held.push(write);
    },
    settle,
  };
}

/** In as few messages as the database allows, in the order in which they came. */
async function sendAll(session: Session, writes: readonly Write[]): Promise<void> {
  let group: Write[] = [];
  let left = mostText;
  for (const write of writes) {
    const size = write.values === undefined ? 0 : JSON.stringify(write.values).length;
    if (group.length > 0 && (size > left || group.some(({ into }) => into === write.into))) {
      await send(session, group);
      group = [];
      left = mostText;
    }
    group.push(write);
    left -= size;
  }
  await send(session, group);
}

async function send(session: Session, writes: readonly Write[]): Promise<void> {
  const [first, ...others] = writes;
  if (first === undefined) {
    return;
  }
  const refused = (error: unknown): never => {
    const isKnown = error instanceof DatabaseError;
    const own = others.length === 0 ? first : writes.find(({ into }) => isKnown && into === error.cause?.table);
    throw isKnown ? (own?.onRefusal?.(error) ?? error) : error;
  };
  const counts = await (others.length === 0
    ? session.run(first.query).then((count) => [count])
    : session.runAll(writes.map(({ query }) => query))
  ).catch(refused);
  for (const [index, { onCount }] of writes.entries()) {
    await onCount?.(counts[index] ?? 0, session);
  }
}
