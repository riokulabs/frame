// Changes the fields of a record that is there (RFC 24 rules 2 to 4, 10 to 17, 32, 35 and 56).
import type { Principal } from "@unpublished/access";
import type { Json, RecordValues, Seen } from "@unpublished/contracts";
import { type Collection, nameIn, plainForm } from "@unpublished/schema";
import { notFound, notYet } from "../error.ts";
import type { Collected, FieldChange } from "../history/history.ts";
import { changeOf, type Filled } from "./content.ts";
import { type Current, currentOf, restrictedIn } from "./current.ts";
import type { Locks, Place } from "./lock.ts";
import { isId, tableIn } from "./places.ts";
import { checkChange, rightBy } from "./rights.ts";
import type { CommitHead } from "./save.ts";
import { checkSeen, hasVersion, type PartOf, type Sightings, versionNeeded } from "./versions.ts";
import { writeChange } from "./write.ts";

export interface Changing extends Place {
  readonly head: CommitHead;
  readonly history: Collected;
  readonly locks: Locks;
  readonly seen: Sightings;
  /** Targets that have to meet the conditions of the right to the action once more at its end. Nothing does that yet. */
  readonly conditional: ReadonlySet<string>;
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
  const changer = rightBy(access, bearers, right, part.name);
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
  checkChange(changer, given);
  const states = collection.fields.filter(({ type }) => type === "state");
  const fields = [...given.map(({ field }) => field), ...states];
  const current = await currentOf({ session }, tableIn(tables, collection), id, fields);
  if (current === undefined) {
    throw notFound();
  }
  refuseLater(changing, about, current);
  const names = new Map(collection.fields.map((field) => [`${field.owner}.${field.id}`, nameIn(collection, field)]));
  await checkSeen(session, current, seen, (field) => {
    const name = names.get(field);
    return name === undefined || restricted.has(name) ? undefined : name;
  });
  return save(changing, about, { given, current, restricted });
}

interface Checked {
  readonly given: readonly Filled[];
  readonly current: Current;
  /** The names of those that somebody may not read before the change. */
  readonly restricted: ReadonlySet<string>;
}

async function save(changing: Changing, about: About, { given, current, restricted }: Checked): Promise<number> {
  const { head, history, tables, session } = changing;
  const { collection, part, id } = about;
  const compared = given.map((filled) => {
    const old = current.values.get(filled.field) ?? null;
    const now = filled.value as Json;
    return { filled, old, now, differs: plainForm(old) !== plainForm(now) };
  });
  const isHidden = ({ filled }: { readonly filled: Filled }) => restricted.has(filled.name);
  if (!compared.some((one) => one.differs || isHidden(one))) {
    return current.version;
  }
  // The changes of one part are one step, as long as no other part changed the record in between (rule 17).
  const version = history.lastPart(id) === part.place ? current.version : current.version + 1;
  await writeChange(session, tables, {
    ...{ collection, id, editVersion: version },
    system: { version, updatedAt: head.now, updatedBy: head.member ?? null },
    filled: compared.filter(({ differs }) => differs).map(({ filled }) => filled),
  });
  // Rule 16 asks for the record after the change as well: it can have hidden a field that is given with its old value.
  const isOpen = compared.every((one) => one.differs || isHidden(one));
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
function refuseLater({ conditional }: Changing, { collection, id }: About, { values }: Current): void {
  if (conditional.has(id)) {
    notYet("a change of a target for which the right to the action has a condition");
  }
  if (collection.mode === "append-only") {
    notYet(`a change in ${collection.name}, whose records can only be added`);
  }
  for (const [field, value] of values) {
    if (field.type === "state" && field.states.find((one) => one.id === value)?.effects.includes("locked") !== false) {
      notYet(`a change of a record in ${collection.name} that a state locks, or whose state is not known`);
    }
  }
}
