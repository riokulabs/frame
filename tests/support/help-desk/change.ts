// Changes one record in memory as RFC 24 says: the rights, the version, the lock and the state. For trying and for tests only.
import { type Access, decide, type Principal } from "@unpublished/access";
import type { RecordValues, Seen } from "@unpublished/contracts";
import { RaisedDataError } from "@unpublished/data";
import type { Collection, Field, Model } from "@unpublished/schema";
import type { Kept } from "./help-desk.ts";
import { loadedIn } from "./loaded.ts";

export interface Rules {
  readonly model: Model;
  readonly ruleOf: Access["ruleOf"];
}
export interface Wanted {
  /** The name of the transition. Absent for an update. */
  readonly transition?: string;
  readonly values: RecordValues;
  readonly seen: Seen | undefined;
}
type StateField = Extract<Field, { type: "state" }>;

export function collectionIn({ collections }: Model, name: string): Collection {
  const found = collections.find((one) => one.name === name);
  if (found === undefined) {
    throw new Error(`The help desk has no collection ${name}.`);
  }
  return found;
}

const reading = ({ model, ruleOf }: Rules, readers: readonly Principal[], record: Kept, fields: readonly Field[]) => {
  const rule = ruleOf(readers, `${record.collection}.read`);
  const loaded = loadedIn(collectionIn(model, record.collection))(record);
  return decide({ rule, reading: rule, record: loaded, after: "no change", fields }).ok;
};
export const mayRead = (rules: Rules, readers: readonly Principal[], record: Kept) =>
  reading(rules, readers, record, []);
/** The fields of a record that each of them may read. */
export const readableIn = (rules: Rules, readers: readonly Principal[], record: Kept) =>
  collectionIn(rules.model, record.collection).fields.filter((field) => reading(rules, readers, record, [field]));

/**
 * Gives the record after the change, or the same one if nothing differs. The refusals come in the order of S-049.
 * `versions` has every version of the record, the one of now last.
 */
export function changed(rules: Rules, bearers: readonly Principal[], versions: readonly Kept[], wanted: Wanted): Kept {
  const now = versions.at(-1);
  if (now === undefined || !mayRead(rules, bearers, now)) {
    throw new RaisedDataError("data.not_found", "There is no such record, or you may not see it.");
  }
  const { transition, values, seen } = wanted;
  const collection = collectionIn(rules.model, now.collection);
  const move = transition === undefined ? undefined : moveOf(collection, transition);
  const after: Kept = { ...now, ...values, ...(move && { [move.field.name]: move.to }) };
  if (seen === undefined) {
    throw new RaisedDataError("data.version_required", "Say which version of the record you saw.");
  }
  // A grant for a transition names no fields: it covers what the transition asks for (RFC 22 rule 6).
  checkRight(rules, bearers, {
    collection,
    now,
    after,
    right: transition ?? "update",
    given: move ? [] : Object.keys(values),
  });
  checkLock(collection, now, move);
  checkVersion(rules, bearers, versions, seen);
  if (move && !move.from.includes(String(now[move.field.name]))) {
    throw new RaisedDataError("state.not_allowed", `This is possible only in the state ${move.from.join(" or ")}.`);
  }
  checkRequired(collection, after, Object.keys(values), move?.require ?? []);
  // In this app, whoever may change a field may also read it. So a version that stays tells nobody a hidden value.
  return differing(collection, now, after).length === 0 ? now : { ...after, version: versionOf(now) + 1 };
}

const versionOf = ({ version }: Kept) => Number(version);
const differing = ({ fields }: Collection, before: Kept, after: Kept) =>
  fields.map(({ name }) => name).filter((name) => (before[name] ?? null) !== (after[name] ?? null));

/** What a transition does, with the names of the states and fields. */
function moveOf({ fields }: Collection, transition: string) {
  for (const field of fields) {
    const found = field.type === "state" && field.transitions.find(({ action }) => action === transition);
    if (found) {
      const stateOf = (id: string) => (field as StateField).states.find((state) => state.id === id)?.name ?? "";
      const require = fields.filter(({ id, owner }) =>
        found.require.some((one) => one.id === id && one.owner === owner),
      );
      return {
        ...{ field, to: stateOf(found.to.id), from: found.from.map(({ id }) => stateOf(id)) },
        require: require.map(({ name }) => name),
      };
    }
  }
  throw new Error(`There is no transition ${transition}.`);
}
type Move = ReturnType<typeof moveOf>;

interface Step {
  readonly collection: Collection;
  readonly now: Kept;
  readonly after: Kept;
  readonly right: string;
  readonly given: readonly string[];
}
function checkRight({ ruleOf }: Rules, bearers: readonly Principal[], { collection, now, after, right, given }: Step) {
  const loaded = loadedIn(collection);
  const fields = collection.fields.filter(({ name }) => given.includes(name));
  const decision = decide({
    ...{ rule: ruleOf(bearers, `${collection.name}.${right}`), reading: ruleOf(bearers, `${collection.name}.read`) },
    ...{ record: loaded(now), after: loaded(after), fields },
  });
  if (!decision.ok) {
    const refused = fields.filter(({ owner, id }) =>
      decision.fields?.some((field) => field.owner === owner && field.id === id),
    );
    throw new RaisedDataError(
      decision.code,
      decision.message ?? "You may not do this.",
      refused.map(({ name }) => name),
    );
  }
}

/** Only a transition out of the state that locks the record gets past the lock. */
function checkLock({ fields, name }: Collection, now: Kept, move: Move | undefined): void {
  const locking = fields.filter(
    (field) =>
      field.type === "state" &&
      field.states.some((state) => state.name === now[field.name] && state.effects.includes("locked")),
  );
  const leaves = (field: Field) => move?.field === field && move.from.includes(String(now[field.name]));
  if (!locking.every(leaves)) {
    throw new RaisedDataError("data.locked", `Its state locks this ${name}.`);
  }
}

/** Every change here replaces a value, so `edit_version` and `version` are the same number. */
function checkVersion(rules: Rules, bearers: readonly Principal[], versions: readonly Kept[], seen: Seen): void {
  const now = versions.at(-1) as Kept;
  const sent = seen.version ?? seen.expectedEditVersion ?? 0;
  if (sent === versionOf(now)) {
    return;
  }
  const collection = collectionIn(rules.model, now.collection);
  const names = versions.flatMap((version, index) => {
    const before = versions[index - 1];
    return before === undefined || versionOf(version) <= sent ? [] : differing(collection, before, version);
  });
  throw new RaisedDataError("data.version_conflict", "The record changed after you read it.", [], {
    version: versionOf(now),
    changed: readableIn(rules, bearers, now).flatMap(({ name }) => (names.includes(name) ? [name] : [])),
  });
}

/** A required field cannot be emptied, and a transition can ask for more of them. */
function checkRequired({ fields }: Collection, after: Kept, given: readonly string[], asked: readonly string[]): void {
  const missing = fields
    .filter(
      (field) => asked.includes(field.name) || (given.includes(field.name) && "required" in field && field.required),
    )
    .map(({ name }) => name)
    .filter((name) => (after[name] ?? null) === null);
  if (missing.length > 0) {
    throw new RaisedDataError("input.invalid", `These fields need a value: ${missing.join(", ")}.`, missing);
  }
}
