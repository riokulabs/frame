// Changes the fields of a record that is there (RFC 24 rules 2 to 4, 10 to 22, 32, 35 and 56).
import { type Access, type Decision, decide, type Principal } from "@unpublished/access";
import type { Loaded } from "@unpublished/conditions";
import type { HistoryOptions, HistoryPage, Json, RecordValues, Seen } from "@unpublished/contracts";
import { type Collection, type Field, nameIn, plainForm, pointsToSeveral } from "@unpublished/schema";
import { notFound, RaisedDataError } from "../error.ts";
import type { Put } from "../held-writes.ts";
import type { Collected, FieldChange, KeptFor } from "../history/history.ts";
import { changeOf, type Filled } from "./content.ts";
import type { Current } from "./current.ts";
import type { Finals } from "./finals.ts";
import { type Known, knownIn, loadedOf, recordOf, restrictedFor } from "./known.ts";
import { checkLinks, loadedWithLinks } from "./links.ts";
import type { Locks, Place } from "./lock.ts";
import type { LookedUp } from "./looked-up.ts";
import { isId, type StoredPast } from "./places.ts";
import {
  afterRule,
  type Creating as Changer,
  hasCondition,
  type NextRecord,
  readsAlways,
  refusalOf,
  rightBy,
} from "./rights.ts";
import type { CommitHead } from "./save.ts";
import { checkCount, differenceOf, forgetLost, isSingle, withLinks, writeLinks } from "./several-links.ts";
import { checkEnd, checkStart, givenBy, type Move, refuseFixed } from "./transition.ts";
import {
  checkSeen,
  hasVersion,
  openNames,
  type PartOf,
  type Sightings,
  versionConflict,
  versionNeeded,
} from "./versions.ts";
import { writeChange } from "./write.ts";

/** One action changes no more records than this. Those that a deletion takes along count too. */
export const mostRecords = 500;

export interface Changing extends Place {
  readonly head: CommitHead;
  readonly history: Collected;
  readonly locks: Locks;
  readonly seen: Sightings;
  readonly finals: Finals;
}

export interface Updating extends Changing {
  /** The IDs of records whose version was another one when the request wanted to lock them. */
  readonly late: ReadonlySet<string>;
  readonly lookedUp: LookedUp;
  readonly known: Known;
  /** How a change of this part is written: together with the history, or at once if code can wait for it. */
  putOf(part: PartOf): Put;
}

export interface About {
  readonly collection: Collection;
  readonly part: PartOf;
  readonly bearers: readonly Principal[];
  readonly id: string;
  /** The transition that it is, if it is one. */
  readonly move?: Move;
}

export interface Removing extends Changing {
  readonly access: Pick<Access, "ruleOf" | "uses" | "wholly">;
}
/** What a deletion did, for what the try holds in memory. */
export interface Removed {
  /** With the version that stands in the trash. */
  readonly gone: readonly NextRecord[];
  readonly unlinked: readonly { readonly collection: Collection; readonly id: string }[];
}
export interface Restoring extends Removing {
  readonly known: Known;
  readonly past?: StoredPast | undefined;
  /** Absent: as long as in an app that says nothing about it. */
  readonly keptFor?: KeptFor | undefined;
}
export interface Restored {
  /** The version of the record that was asked for. */
  readonly version: number;
  readonly back: readonly NextRecord[];
  /** Those that got their link back. */
  readonly linked: readonly { readonly collection: Collection; readonly id: string }[];
}
/** Brings a record back with what the same deletion took along. */
export type Restore = (restoring: Restoring, about: Omit<About, "move">) => Promise<Restored>;
/** Deletes a record with what belongs to it. */
export type Remove = (removing: Removing, about: Omit<About, "move">, seen: Seen) => Promise<Removed>;

/** Where the history of a record is read. */
export interface PastPlace extends Pick<Place, "model" | "tables" | "session"> {
  readonly access: Pick<Access, "ruleOf" | "pastOf" | "wholly">;
  readonly past?: StoredPast | undefined;
  /** Absent: as long as in an app that says nothing about it. */
  readonly keptFor?: KeptFor | undefined;
}
export interface AskingPast {
  readonly collection: Collection;
  readonly bearers: readonly Principal[];
  readonly id: string;
  readonly now: string;
}
/** Gives the history of a record to whoever may read it. */
export type ReadPast = (place: PastPlace, asking: AskingPast, options?: HistoryOptions) => Promise<HistoryPage>;

/** Gives the version of now. The order of the refusals is that of S-049: the first that applies is told. */
export async function update(changing: Updating, about: About, values: RecordValues, seen: Seen): Promise<number> {
  const { access, locks } = changing;
  const { collection, part, bearers, id, move } = about;
  const right = `${collection.name}.${move?.transition.action ?? "update"}`;
  const changer = changerOf(rightBy(access, bearers, right, part.name));
  const isReadable = readsAlways(access, bearers, collection);
  const given = move
    ? givenBy(collection, move, values, isReadable)
    : changeOf(collection, values, { isFromCode: changer.declared, isReadable });
  if (!isId(id)) {
    throw notFound();
  }
  // Whoever is late goes the same way without a lock, so that they are refused for the same reason as anybody else.
  const isLate = part.asked && changing.late.has(id);
  if (!isLate) {
    await locks([{ collection, id }]);
  }
  // Only now, with a statement that begins after the lock. Without one, the record can change again.
  const { known } = isLate ? { known: knownIn(changing) } : changing;
  const current = await known.read(about);
  const restricted = current && (await restrictedFor(changing, bearers, recordOf(collection, current)));
  if (current === undefined || restricted === undefined) {
    throw notFound();
  }
  checkGiven(given, restricted, seen, () => changing.seen.isSafe(part, id, right));
  const linked = await withLinks(changing, bearers, given, (field) => linksNow(current, field));
  const change = changeFrom(changing, about, { given, linked, current, restricted });
  await checkRights(changing, about, changer, change);
  refuseFixed(collection, current, move);
  await checkSeen(changing, current, seen, openNames(collection, restricted));
  if (isLate) {
    // The version has become right since. Nobody has locked the record, so nothing may be saved.
    throw versionConflict(current.version, []);
  }
  if (move !== undefined) {
    checkStart(move, current, !restricted.has(nameIn(collection, move.field)));
    checkEnd(move, change.next.filled);
  }
  checkCounts(change);
  return change.isWritten ? save(changing, about, changer, change) : current.version;
}

/** What needs no look at the links. `isSafe`: nobody can have changed what the code of this action has seen. */
function checkGiven(
  given: readonly Filled[],
  restricted: ReadonlySet<string>,
  seen: Seen,
  isSafe: () => boolean,
): void {
  if (needsVersion(given, seen) && !isSafe()) {
    throw versionNeeded();
  }
  // Before any link is looked at: at the limit, the answer would tell whether one is there.
  const unread = given.filter((one) => isSingle(one) && restricted.has(one.name)).map(({ name }) => name);
  if (unread.length > 0) {
    throw new RaisedDataError("access.field_denied", "You may not write this field.", unread);
  }
}

function checkCounts({ given, compared }: Change): void {
  for (const { filled, old, now } of compared) {
    if (pointsToSeveral(filled.field)) {
      const isList = given.some((one) => one.field === filled.field && !isSingle(one));
      checkCount(now as readonly string[], isList ? undefined : (old as readonly string[]));
    }
  }
}

const linksNow = ({ values }: Current, field: Field) => (values.get(field) ?? []) as readonly string[];

/** Single links replace nothing. A whole list needs `version` itself: the other number does not rise when somebody adds one. */
function needsVersion(given: readonly Filled[], seen: Seen): boolean {
  const replacing = given.filter((one) => !isSingle(one));
  const isList = replacing.some(({ field }) => pointsToSeveral(field));
  return replacing.length > 0 && (isList ? seen.version === undefined : !hasVersion(seen));
}

/** Where the action declares what it writes, no grant is asked, so nothing is read for one either. */
const changerOf = ({ rule, declared }: Changer): Changer =>
  declared ? { declared, rule: { ...rule, sides: [{ parts: [] }] } } : { declared, rule };

interface Checked {
  readonly given: readonly Filled[];
  /** The same, but with all that a field with several links points to after the change. */
  readonly linked: readonly Filled[];
  readonly current: Current;
  /** The names of those that somebody may not read before the change. */
  readonly restricted: ReadonlySet<string>;
}

interface Compared {
  readonly filled: Filled;
  readonly old: Json;
  readonly now: Json;
  readonly differs: boolean;
}

interface Change extends Checked {
  readonly compared: readonly Compared[];
  readonly isWritten: boolean;
  readonly next: NextRecord;
}

/** All of it in memory: nothing is written before the rights and the version were tested. */
function changeFrom({ head, history }: Changing, { collection, part, id }: About, checked: Checked): Change {
  const { linked, current, restricted } = checked;
  const compared = linked.map((filled) => {
    const old = current.values.get(filled.field) ?? null;
    const now = filled.value as Json;
    return { filled, old, now, differs: plainForm(old) !== plainForm(now) };
  });
  const isWritten = compared.some(({ differs, filled }) => differs || restricted.has(filled.name));
  // The changes of one part are one step, as long as no other part changed the record in between (rule 17).
  const isSameStep = !isWritten || history.lastPart(id) === part.place;
  const kept = [...current.values].filter(([field]) => !linked.some((one) => one.field === field));
  const { createdAt, createdBy } = current;
  const next: NextRecord = {
    ...{ collection, id, wasThere: true },
    system: {
      ...{ id, createdAt, createdBy, version: isSameStep ? current.version : current.version + 1 },
      ...(isWritten ? { updatedAt: head.now, updatedBy: head.member ?? null } : current.updated),
    },
    filled: [
      ...linked,
      ...kept.map(([field, value]) => ({ name: nameIn(collection, field), field, value, isGiven: false })),
    ],
  };
  return { ...checked, compared, isWritten, next };
}

/** Before the change and after it. Whoever may not read what they point to hears that first (rules 5 to 7 and 9). */
async function checkRights(changing: Updating, about: About, changer: Changer, change: Change): Promise<void> {
  const { next, given, current } = change;
  const { collection, bearers, move, part } = about;
  await checkLinks(changing, bearers, next, (one) => changing.lookedUp.has(part, one));
  const { rule, declared } = changer;
  // The right to a transition covers what it needs (rule 9).
  const fields = move === undefined ? given.map(({ field }) => field) : [];
  // `restrictedFor` has asked for the right to read it.
  const question = { rule, declared, fields, reading: "new record" } as const;
  if (!hasCondition(rule)) {
    return refuse(decide({ ...question, record: unasked, after: "no change" }), given);
  }
  const record = await loadedOf(changing, recordOf(collection, current), rule);
  if (record === undefined) {
    throw notFound();
  }
  const after = await loadedWithLinks(changing, bearers, next, afterRule(rule));
  refuse(decide({ ...question, record, after }), given);
}

function refuse(decision: Decision, given: readonly Filled[]): void {
  if (!decision.ok) {
    throw refusalOf(decision, given);
  }
}

const neverAsked = () => {
  throw new TypeError("A right without a condition asks nothing of the record.");
};
const unasked: Loaded = { value: neverAsked, has: neverAsked };

async function save(changing: Updating, about: About, { rule }: Changer, change: Change): Promise<number> {
  const { head, history, tables, session, finals, known } = changing;
  const { collection, part, id, bearers } = about;
  const { given, compared, current, restricted, next } = change;
  const version = Number(next.system.version);
  const replaced = compared.filter(({ differs, filled }) => differs || restricted.has(filled.name));
  const isReplacing = replaced.some(({ filled }) => given.some((one) => one.field === filled.field && !isSingle(one)));
  const editVersion = isReplacing ? version : current.editVersion;
  const written = {
    ...{ collection, id, editVersion },
    system: { version, updatedAt: head.now, updatedBy: head.member ?? null },
    filled: compared.filter(({ differs }) => differs).map(({ filled }) => filled),
  };
  await writeChange(session, tables, written, changing.putOf(part));
  const several = compared.flatMap(({ filled, old, now }) =>
    pointsToSeveral(filled.field)
      ? [{ filled, ...differenceOf(old as readonly string[], now as readonly string[]) }]
      : [],
  );
  for (const { filled, ...difference } of several) {
    await writeLinks(session, tables, { collection, id }, filled, difference);
    if (version === current.version && given.some((one) => one.field === filled.field && !isSingle(one))) {
      // A deletion of the same step can have taken links away, and by the version alone nobody knows which came first.
      await forgetLost(session, head.id, { id, field: filled.field });
    }
  }
  finals.changed({ collection, id, rule });
  changing.seen.changed(id, current.version, version);
  known.changed(collection, {
    ...{ ...current, version, editVersion },
    updated: { updatedAt: head.now, updatedBy: head.member ?? null },
    values: new Map(next.filled.map(({ field, value }) => [field, value as Json])),
  });
  // Rule 16 asks for the record after the change as well: it can have hidden a field that is given with its old value.
  const isOpen = compared.every(({ differs, filled }) => differs || restricted.has(filled.name));
  const after = isOpen ? restricted : await restrictedFor(changing, bearers, next);
  const fields = compared.map(({ filled: { field, name }, old, now }): FieldChange => {
    const links = several.find(({ filled }) => filled.field === field);
    const isWhole = links !== undefined && given.some((one) => one.field === field && !isSingle(one));
    return {
      ...(links === undefined ? { field, old, now } : { field, old: links.gone, now: links.come, links: true }),
      ...(isWhole && { whole: true }),
      counts: (restricted.has(name) || after === undefined || after.has(name)) && (links === undefined || isWhole),
    };
  });
  history.add({ collection, id, kind: "update", version, part: part.place, fields, updated: current.updated });
  return version;
}
