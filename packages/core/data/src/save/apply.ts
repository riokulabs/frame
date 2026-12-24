// Changes the fields of a record that is there (RFC 24 rules 2 to 4, 10 to 17, 32, 35 and 56).
import { type Decision, decide, type Principal } from "@unpublished/access";
import { type Loaded, needsOf, type Part } from "@unpublished/conditions";
import type { Json, RecordValues, Seen } from "@unpublished/contracts";
import { type Collection, type Field, nameIn, plainForm } from "@unpublished/schema";
import { notFound, notYet } from "../error.ts";
import type { Collected, FieldChange } from "../history/history.ts";
import { changeOf, type Filled } from "./content.ts";
import { type Current, currentOf, restrictedIn } from "./current.ts";
import type { Finals } from "./finals.ts";
import { checkLinks, loadedWithLinks } from "./links.ts";
import { loadedFor, relatedIn, wholeOf } from "./loaded.ts";
import type { Locks, Place } from "./lock.ts";
import { isId, tableIn } from "./places.ts";
import { afterRule, type Creating as Changer, hasCondition, type NextRecord, refusalOf, rightBy } from "./rights.ts";
import type { CommitHead } from "./save.ts";
import { checkSeen, hasVersion, type PartOf, type Sightings, versionNeeded } from "./versions.ts";
import { writeChange } from "./write.ts";

export interface Changing extends Place {
  readonly head: CommitHead;
  readonly history: Collected;
  readonly locks: Locks;
  readonly seen: Sightings;
  readonly finals: Finals;
}

interface About {
  readonly collection: Collection;
  readonly part: PartOf;
  readonly bearers: readonly Principal[];
  readonly id: string;
}

/** Gives the version of now. The order of the refusals is that of S-049: the first that applies is told. */
export async function update(changing: Changing, about: About, values: RecordValues, seen: Seen): Promise<number> {
  const { access, tables, session, locks } = changing;
  const { collection, part, bearers, id } = about;
  const right = `${collection.name}.update`;
  const changer = changerOf(rightBy(access, bearers, right, part.name));
  const given = changeOf(collection, values);
  if (!isId(id)) {
    throw notFound();
  }
  await locks([{ collection, id }]);
  // Only now, with statements that begin after the lock.
  const restricted = await restrictedIn(changing, about);
  if (restricted === undefined) {
    throw notFound();
  }
  if (given.length > 0 && !hasVersion(seen) && !changing.seen.isSafe(part, id, right)) {
    throw versionNeeded();
  }
  const fields = fieldsFor(collection, changer, given);
  const current = await currentOf({ session }, tableIn(tables, collection), id, fields);
  if (current === undefined) {
    throw notFound();
  }
  const change = changeFrom(changing, about, { given, current, restricted });
  await checkRights(changing, about, changer, change);
  refuseLater(about, current);
  const names = new Map(collection.fields.map((field) => [`${field.owner}.${field.id}`, nameIn(collection, field)]));
  await checkSeen(session, current, seen, (field) => {
    const name = names.get(field);
    return name === undefined || restricted.has(name) ? undefined : name;
  });
  return change.isWritten ? save(changing, about, changer, change) : current.version;
}

/** Those that are compared, and those that a rule or a later test asks about. */
function fieldsFor(collection: Collection, { rule }: Changer, given: readonly Filled[]): readonly Field[] {
  const after = wholeOf(afterRule(rule));
  if (relatedIn(after).length > 0) {
    return collection.fields; // Along a relation, a rule can come back to this record and ask for any of them.
  }
  const asked = needsOf(after).fields.map(keyOf);
  const names = new Set([...asked, ...given.map(({ field }) => keyOf(field))]);
  return collection.fields.filter(
    (field) => names.has(keyOf(field)) || field.type === "state" || field.type === "relation",
  );
}
/** Nothing for what `data` itself writes: each row has that. */
function keyOf(part: Part): string {
  const field = "currencyOf" in part ? part.currencyOf : part;
  return "owner" in field ? `${field.owner}.${field.id}` : "";
}

/** Where the action declares what it writes, no grant is asked, so nothing is read for one either. */
const changerOf = ({ rule, declared }: Changer): Changer =>
  declared ? { declared, rule: { ...rule, sides: [{ parts: [] }] } } : { declared, rule };

interface Checked {
  readonly given: readonly Filled[];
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
  const { given, current, restricted } = checked;
  const compared = given.map((filled) => {
    const old = current.values.get(filled.field) ?? null;
    const now = filled.value as Json;
    return { filled, old, now, differs: plainForm(old) !== plainForm(now) };
  });
  const isWritten = compared.some(({ differs, filled }) => differs || restricted.has(filled.name));
  // The changes of one part are one step, as long as no other part changed the record in between (rule 17).
  const isSameStep = !isWritten || history.lastPart(id) === part.place;
  const kept = [...current.values].filter(([field]) => !given.some((one) => one.field === field));
  const { createdAt, createdBy } = current;
  const next: NextRecord = {
    ...{ collection, id, wasThere: true },
    system: {
      ...{ id, createdAt, createdBy, version: isSameStep ? current.version : current.version + 1 },
      ...(isWritten ? { updatedAt: head.now, updatedBy: head.member ?? null } : current.updated),
    },
    filled: [
      ...given,
      ...kept.map(([field, value]) => ({ name: nameIn(collection, field), field, value, isGiven: false })),
    ],
  };
  return { ...checked, compared, isWritten, next };
}

/** Before the change and after it. Whoever may not read what they point to hears that first (rules 5 to 7 and 9). */
async function checkRights(changing: Changing, about: About, changer: Changer, { next, given }: Change): Promise<void> {
  const { tables, session } = changing;
  const { collection, bearers, id } = about;
  await checkLinks(changing, bearers, next);
  const { rule, declared } = changer;
  // `restrictedIn` has asked for the right to read it.
  const question = { rule, declared, fields: given.map(({ field }) => field), reading: "new record" } as const;
  if (!hasCondition(rule)) {
    return refuse(decide({ ...question, record: unasked, after: "no change" }), given);
  }
  const record = await loadedFor(session, tables, { table: tableIn(tables, collection), id, rule });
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

async function save(changing: Changing, about: About, { rule }: Changer, change: Change): Promise<number> {
  const { head, history, tables, session, finals } = changing;
  const { collection, part, id } = about;
  const { compared, restricted, next } = change;
  const version = Number(next.system.version);
  await writeChange(session, tables, {
    ...{ collection, id, editVersion: version },
    system: { version, updatedAt: head.now, updatedBy: head.member ?? null },
    filled: compared.filter(({ differs }) => differs).map(({ filled }) => filled),
  });
  finals.changed({ collection, id, rule });
  // Rule 16 asks for the record after the change as well: it can have hidden a field that is given with its old value.
  const isOpen = compared.every(({ differs, filled }) => differs || restricted.has(filled.name));
  const after = isOpen ? restricted : await restrictedIn(changing, about);
  const fields = compared.map(
    ({ filled: { field, name }, old, now }): FieldChange => ({
      ...{ field, old, now },
      counts: restricted.has(name) || after === undefined || after.has(name),
    }),
  );
  history.add({ collection, id, kind: "update", version, part: part.place, fields });
  return version;
}

/** What a later slice tests is a fault of the framework until then, and never passed over. */
function refuseLater({ collection }: About, { values }: Current): void {
  if (collection.mode === "append-only") {
    notYet(`a change in ${collection.name}, whose records can only be added`);
  }
  for (const [field, value] of values) {
    if (field.type === "state" && field.states.find((one) => one.id === value)?.effects.includes("locked") !== false) {
      notYet(`a change of a record in ${collection.name} that a state locks, or whose state is not known`);
    }
  }
}
