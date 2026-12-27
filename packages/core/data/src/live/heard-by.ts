// Which changes a listener may hear of (RFC 68 rules 20 to 22 and 39). Nothing is remembered about them: they are asked for with the
// rights of this moment, in the way of `find`.
import { createHash } from "node:crypto";
import { withoutMember } from "@unpublished/access";
import type { FoundRecord } from "@unpublished/contracts";
import { DatabaseError, type SavedChange, type Session } from "@unpublished/database";
import { type Field, nameIn } from "@unpublished/schema";
import { DataError, RaisedDataError } from "../error.ts";
import { allThatFit, amongThese, askedIn, type InCode, noted } from "../find/find.ts";
import { readableIn } from "../save/save.ts";

export interface Hearing extends Omit<InCode, "asker" | "workspaceId" | "markKeys" | "saw" | "inSession"> {
  /** What the listener asked for, as in `find`. Absent: every record that they may read. */
  readonly where?: unknown;
}
/** It never has a value, and nothing says that a change was left out. */
export interface HeardChange {
  readonly id: string;
  /** The one of now, which can be higher than that of the change. */
  readonly version: number;
}

/** So many IDs stand in one statement. */
const mostAtOnce = 200;

interface Changed {
  /** Then the listener hears of it whatever they may read of it: it was not there before. */
  isNew: boolean;
  /** The owner and the ID of each field, with a dot. */
  readonly keys: Set<string>;
}

/** A page is told of these that they are gone. If its list is longer, it is told of none. */
export const mostRemembered = 1000;

export interface Listener extends Pick<Hearing, "from" | "bearers" | "where"> {
  readonly changes: readonly SavedChange[];
  /** Whether they can still find these, whatever has changed. `all`: everything that they can find, for a page that begins. */
  readonly known?: readonly string[] | "all";
}
/** What a listener hears, and what they can find now of all that was asked about. */
export interface Found {
  readonly heard: readonly HeardChange[];
  /** Absent: `all` was asked, and it is more than anybody remembers. */
  readonly found?: readonly string[];
}
/** `error`: this listener is refused as by `find`, or asks for something wrong. The others have their answers all the same. */
export type Heard = Found | { readonly error: unknown };
type ForAll = Omit<Hearing, keyof Listener>;

/**
 * Each record once, in no promised order. Refuses what `find` refuses, also if nothing has changed. `session` has to begin
 * after the changes were found: then a right that was lost before one of them was saved counts no more.
 */
export async function heardBy(
  session: Session,
  hearing: Hearing,
  changes: readonly SavedChange[],
): Promise<readonly HeardChange[]> {
  const [answer] = await heardByEach(session, hearing, [{ ...hearing, changes }]);
  if (answer === undefined || "error" in answer) {
    throw answer?.error;
  }
  return answer.heard;
}

/**
 * The same for many listeners of one company, in their order. Those with the same roles who ask the same share one
 * question, unless a rule in it names the member. Then each is asked about alone. An answer is good only for this call.
 */
export async function heardByEach(
  session: Session,
  forAll: ForAll,
  listeners: readonly Listener[],
): Promise<readonly Heard[]> {
  const answers = new Map<Listener, Heard>();
  for (const group of groupsOf(forAll, listeners)) {
    const [first] = group;
    const shared =
      first && group.length > 1
        ? await answerFor(session, forAll, { ...first, bearers: withoutMember(first.bearers) })
        : undefined;
    for (const one of group) {
      const { answer } = shared?.namesMember === false ? shared : await answerFor(session, forAll, one);
      answers.set(one, answer);
    }
  }
  return listeners.map((one) => answers.get(one) as Heard);
}

/**
 * The same in transactions of its own. One question that takes too long must not keep the others from hearing: then each
 * group is asked about by itself, and only those of the slow one are refused, with `data.query_too_slow`.
 */
export async function heardApart(
  read: <T>(run: (session: Session) => Promise<T>) => Promise<T>,
  forAll: ForAll,
  listeners: readonly Listener[],
): Promise<readonly Heard[]> {
  const asked = (some: readonly Listener[]) => read((session) => heardByEach(session, forAll, some));
  try {
    return await asked(listeners);
  } catch (error) {
    if (!isTooSlow(error)) {
      throw error;
    }
  }
  const answers = new Map<Listener, Heard>();
  for (const group of groupsOf(forAll, listeners)) {
    const found = await asked(group).catch((error: unknown): Heard => {
      if (isTooSlow(error)) {
        return { error: new RaisedDataError("data.query_too_slow", "This question took too long.") };
      }
      throw error;
    });
    group.forEach(
      (one, index) => void answers.set(one, "error" in found || "heard" in found ? found : (found[index] as Heard)),
    );
  }
  return listeners.map((one) => answers.get(one) as Heard);
}
const isTooSlow = (error: unknown) => error instanceof DatabaseError && error.code === "database.too_slow";

/** Whoever asks something wrong is alone, so that each hears of their own mistake. */
function groupsOf(forAll: ForAll, listeners: readonly Listener[]): Iterable<readonly Listener[]> {
  const known = new Map<readonly SavedChange[], string>();
  const changesOf = (changes: readonly SavedChange[]) => {
    const text = known.get(changes) ?? JSON.stringify(changes);
    known.set(changes, text);
    return text;
  };
  return Map.groupBy(listeners, (one) => {
    const asked = askedIn({ ...forAll, from: one.from }, one.where);
    return asked === undefined
      ? one
      : JSON.stringify([one.from, asked, withoutMember(one.bearers), changesOf(one.changes), digestOf(one.known)]);
  }).values();
}

/** Short, because very many pages can ask about a thousand IDs each. */
const digestOf = (known: Listener["known"]) =>
  known === undefined || known === "all" ? known : createHash("sha256").update(known.join()).digest("base64");

interface Answered {
  readonly answer: Heard;
  /** Whether a rule that was used does, also one for related records. Then the answer is only for whoever asked. */
  readonly namesMember: boolean;
}

async function answerFor(
  session: Session,
  { access, ...forAll }: ForAll,
  { changes, known, ...listener }: Listener,
): Promise<Answered> {
  const rules = noted(access);
  try {
    const answer = await hear(session, { ...forAll, ...listener, access: rules.access }, changes, known);
    return { answer, namesMember: rules.namesMember() };
  } catch (error) {
    // Another one is a failure of the database, or a fault. After it, nobody has an answer.
    if (error instanceof DataError || error instanceof TypeError) {
      return { answer: { error }, namesMember: rules.namesMember() };
    }
    throw error;
  }
}

async function hear(
  session: Session,
  { where, ...hearing }: Hearing,
  changes: readonly SavedChange[],
  known: Listener["known"] = [],
): Promise<Found> {
  const collection = readableIn(hearing.model, hearing.from);
  const changed = changedIn(changes, session.workspaceId, `${collection.owner}.${collection.id}`);
  const names = new Map(collection.fields.map((field: Field) => [keyOf(field), nameIn(collection, field)]));
  const select = new Set([...changed.values()].flatMap(({ keys }) => namesOf(keys, names)));
  const find = amongThese(hearing, { ...(where !== undefined && { where }), select: [...select] });
  const ids = [...new Set([...changed.keys(), ...(known === "all" ? [] : known)])];
  const heard: HeardChange[] = [];
  const still: string[] = [];
  for (let from = 0; from < ids.length; from += mostAtOnce) {
    const found = await find(session, ids.slice(from, from + mostAtOnce));
    const told = found.filter((record) => isToTell(record, changed.get(record.id), names));
    heard.push(...told.map(({ id, version }) => ({ id, version: Number(version) })));
    still.push(...found.map(({ id }) => id));
  }
  const found = known === "all" ? await allThatFit(session, hearing, where, mostRemembered) : still;
  return { heard, ...(found && { found }) };
}

type Names = ReadonlyMap<string, string>;
/** A field that this release does not know has no name, and so counts as one that nobody may read. */
const namesOf = (keys: ReadonlySet<string>, names: Names) => [...keys].flatMap((key) => names.get(key) ?? []);

function isToTell({ restricted = [] }: FoundRecord, changed: Changed | undefined, names: Names): boolean {
  if (changed === undefined) {
    return false;
  }
  return changed.isNew || namesOf(changed.keys, names).some((name) => !restricted.includes(name));
}

/** Several changes of a record count together. */
function changedIn(changes: readonly SavedChange[], workspaceId: string, collection: string): Map<string, Changed> {
  const all = new Map<string, Changed>();
  for (const change of changes) {
    if (change.workspaceId === workspaceId && change.collection === collection) {
      const one = all.get(change.record) ?? { isNew: false, keys: new Set() };
      one.isNew ||= change.kind === "create" || change.kind === "restore";
      for (const key of change.fields) {
        one.keys.add(key);
      }
      all.set(change.record, one);
    }
  }
  return all;
}

const keyOf = ({ owner, id }: Pick<Field, "owner" | "id">) => `${owner}.${id}`;
