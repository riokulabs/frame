// Reads the grants of a role (RFC 22 rules 3, 6, 8 to 10, 15, 16 and 23).
import { type CatalogAction, closestName, type Ref, safeText, safeValue } from "@unpublished/contracts";
import type { Collection, CoreCollection, Model, SystemField } from "@unpublished/schema";
import { fixForAdded } from "./added-name.ts";
import type { Attributes } from "./expand.ts";
import { noSize } from "./limits.ts";
import { type ReadCondition, readFunction, readWritten } from "./read-function.ts";
import type { Report } from "./report.ts";

/** One grant of a role. */
export interface ReadGrant {
  /** Where it stands in its role. */
  readonly place: string;
  readonly right: string;
  /** Of the record that it is about. Absent for an action without a target. */
  readonly collection?: Ref;
  /** Without a `where`, one that every record fits. */
  readonly before: ReadCondition;
  /** Only for a change: `check`, or the same as before. */
  readonly after?: ReadCondition;
  /** The owner and the ID of each, with a dot. Empty where the right is not about fields. */
  readonly fields: ReadonlySet<string>;
  /** Whether it also opens what a record was before. Only a grant for reading can. */
  readonly opensPast: boolean;
}

export interface Around {
  readonly model: Model;
  readonly catalog: readonly CatalogAction[];
  readonly attributes: Attributes | undefined;
  /** The conditions are plain data, as in a manifest, and no functions. */
  readonly isWritten?: boolean;
  readonly report: Report;
}
type AnyCollection = Collection | CoreCollection;
type RuleKey = "where" | "check" | "fields" | "history";
export interface Right {
  readonly name: string;
  /** Whoever has to agree that others get it: the owner of the collection, and that of the action. */
  readonly owners: readonly string[];
  readonly collection?: AnyCollection;
  readonly isReading?: boolean;
  /** What a grant for it may have (rule 6). */
  readonly keys: readonly RuleKey[];
}

/** The entries of a plain object, without running a getter. Undefined for anything else. */
export function entriesOf(value: unknown): ReadonlyMap<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    return undefined;
  }
  const entries = Reflect.ownKeys(value).map(
    (key) => [String(key), Object.getOwnPropertyDescriptor(value, key)] as const,
  );
  return entries.every(([, entry]) => entry !== undefined && "value" in entry)
    ? new Map(entries.map(([key, entry]) => [key, entry?.value]))
    : undefined;
}

export function readGrants(written: unknown, around: Around): readonly ReadGrant[] {
  const role = entriesOf(written);
  const grants = role?.get("grants");
  if (role !== undefined) {
    checkKeys(role, ["grants"], "", around.report);
  }
  if (!Array.isArray(grants)) {
    around.report("grants", "A role needs a list of grants.", 'write `{ grants: [allow("<right>")] }`.');
    return [];
  }
  return Array.from(grants, (grant: unknown, at) => readGrant(grant, `grants[${at}]`, around)).flat();
}

/** Each key has to be one that counts, and to have a value: a forgotten one would leave a grant for every record. */
export function checkKeys(
  given: ReadonlyMap<string, unknown>,
  known: readonly string[],
  place: string,
  report: Report,
) {
  for (const [key, value] of given) {
    const at = place === "" ? safeText(key) : `${place}.${safeText(key)}`;
    if (!known.includes(key)) {
      report(at, `${safeValue(key)} means nothing here.`, `write only ${known.join(", ")}.`);
    } else if (value === undefined) {
      const fix = "give it a value or take it out. Two files that import each other can cause this.";
      report(at, `${safeValue(key)} is there, but undefined.`, fix);
    }
  }
}

/** One for each right that it names. */
function readGrant(given: unknown, place: string, around: Around): readonly ReadGrant[] {
  const { report } = around;
  const grant = entriesOf(given);
  if (grant === undefined || !grant.has("right")) {
    report(place, "This is no grant.", 'write `allow("<right>")`.');
    return [];
  }
  checkKeys(grant, ["right", "written"], place, report);
  const rights = rightsOf(grant.get("right"), `${place}.right`, around);
  const written = grant.get("written");
  const rule = written === undefined ? new Map<string, unknown>() : entriesOf(written);
  if (rule === undefined) {
    report(place, "The rule of this grant is no plain object.", "write `{ where, check, fields }`.");
    return [];
  }
  checkKeys(rule, ["where", "check", "fields", "history"], place, report);
  if (rights.length === 0) {
    readRuleOf(rule, undefined, place, around); // For the mistakes in it, so that all show at once.
  }
  return readForEach(rule, rights, place, around);
}

/** Those that there are. Whatever is wrong with the others is told. */
function rightsOf(given: unknown, place: string, around: Around): readonly Right[] {
  if (!Array.isArray(given)) {
    return [rightOf(given, place, around) ?? []].flat();
  }
  if (given.length === 0) {
    around.report(place, "This list names no right.", "name one, or take the grant out.");
  }
  return Array.from(given, (name: unknown, index) => {
    const at = `${place}[${index}]`;
    if (typeof name === "string" && given.indexOf(name) < index) {
      around.report(at, `${safeValue(name)} stands in this list already.`, "take it out.");
      return [];
    }
    return rightOf(name, at, around) ?? [];
  }).flat();
}

/**
 * Reads the rule once for each right. The same mistake is told once. If it is none for some of the rights, the fix also says
 * which ones to take apart, because nothing may be left out for one of them without a word.
 */
function readForEach(
  rule: ReadonlyMap<string, unknown>,
  rights: readonly Right[],
  place: string,
  around: Around,
): readonly ReadGrant[] {
  const mistakes = new Map<string, { readonly told: Parameters<Report>; readonly about: Set<string> }>();
  const grants = rights.map((right) => {
    const note = (...told: Parameters<Report>) => {
      const key = JSON.stringify(told.slice(0, 2));
      const mistake = mistakes.get(key) ?? { told, about: new Set() };
      mistakes.set(key, mistake);
      mistake.about.add(right.name);
    };
    const { saw, mayShow, areSecretsRead } = around.report;
    const report = Object.assign(note, { saw, mayShow, areSecretsRead });
    return readRuleOf(rule, right, place, { ...around, report }) ?? [];
  });
  for (const { told, about } of mistakes.values()) {
    const [at, message, fix] = told;
    const apart = `Or give ${[...about].map(safeValue).join(", ")} a grant of ${about.size === 1 ? "its" : "their"} own.`;
    around.report(at, message, about.size === rights.length ? fix : `${fix} ${apart}`);
  }
  return grants.flat();
}

const everyRecord: ReadCondition = { kind: "access", condition: { and: [] }, place: "", size: noSize };

export function readRuleOf(
  rule: ReadonlyMap<string, unknown>,
  right: Right | undefined,
  place: string,
  { model, attributes, isWritten = false, report }: Around,
): ReadGrant | undefined {
  /** Whether there is something to read. It is read even if the right is wrong, so that all mistakes show at once. */
  const has = (key: RuleKey) => {
    if (rule.get(key) === undefined) {
      return false;
    }
    const isAllowed = right === undefined || right.keys.includes(key);
    if (!isAllowed) {
      const keys = right.keys.filter((one) => !(isWritten && one === "history"));
      const fix = keys.length === 0 ? "take it out." : `write only ${keys.join(", ")}.`;
      report(`${place}.${key}`, `A grant for ${safeText(right.name)} cannot have ${safeValue(key)}.`, fix);
    }
    return isAllowed;
  };
  const read = isWritten ? readWritten : readFunction;
  const conditionIn = (key: "where" | "check") =>
    has(key)
      ? read(rule.get(key), `${place}.${key}`, { model, collection: right?.collection, attributes, report })
      : everyRecord;
  const before = conditionIn("where");
  const check = conditionIn("check");
  const list = has("fields") ? rule.get("fields") : undefined;
  // In a manifest this key is refused as an unknown one.
  const history = !isWritten && has("history") && readHistory(rule.get("history"), `${place}.history`, report);
  if (right === undefined) {
    return undefined;
  }
  const { name, collection, isReading = false, keys } = right;
  const fields =
    collection !== undefined && keys.includes("fields")
      ? fieldsOf(list, collection, { place: `${place}.fields`, isReading, isWritten, report })
      : new Set<string>();
  // One with a fault is never taken for one that is not there.
  if (before === undefined || check === undefined) {
    return undefined;
  }
  return {
    ...{ place, right: name },
    ...(collection === undefined ? {} : { collection: { owner: collection.owner, id: collection.id } }),
    before,
    ...(keys.includes("check") ? { after: rule.has("check") ? check : before } : {}),
    fields,
    opensPast: isReading && (history || before === everyRecord),
  };
}

/** Whether a grant or a restriction for reading leaves the history open. */
export function readHistory(given: unknown, place: string, report: Report): boolean {
  if (typeof given !== "boolean") {
    report(place, "This is neither true nor false.", "write `history: true`, or take it out.");
  }
  return given === true;
}

export const collectionNamed = (model: Model, name: unknown) =>
  [...model.collections, ...model.core].find((one): one is AnyCollection => one.name === name);

/** The keys of the table in rule 6. */
const ofCollection: Readonly<Record<string, readonly RuleKey[]>> = {
  create: ["where", "fields"],
  update: ["where", "check", "fields"],
  delete: ["where"],
};
const reading = /^(?<name>.+)\.read$/u;

/** Those that belong to no collection and no action, with what they allow. They count in every workspace (RFC 37 rule 28). */
export const coreRights: ReadonlyMap<string, string> = new Map([
  ["core.description.read", "read the description of the app"],
  ["core.role.list", "see the roles of every member"],
  ["core.token.list", "see the tokens of every member, but no secret"],
]);

/** One can be without: nobody can be given the replacing of a token (RFC 39 rule 29). */
const hasRight = ({ name, permissions }: CatalogAction): boolean => permissions.includes(name);
export const namesOfRights = (catalog: readonly CatalogAction[]): readonly string[] =>
  catalog.filter(hasRight).map(({ name }) => name);

export function rightOf(name: unknown, place: string, around: Around): Right | undefined {
  const right = findRight(name, around);
  if (right === undefined) {
    const close = around.isWritten === true && typeof name === "string" ? closeRight(name, around) : undefined;
    around.report.saw(close);
    const beside = close === undefined ? rightsBeside(name, around) : [];
    const start = close === undefined ? "write" : `write ${safeValue(close)} if you mean that, or another`;
    const what =
      beside.length === 0 ? '"<collection>.read" or the name of one action' : `one of these: ${beside.join(", ")}`;
    const fix = `${start} ${what}. There is no sign for "all".`;
    around.report(place, `No collection and no action gives the right ${safeValue(name)}.`, fix);
  }
  return right;
}

const closeRight = (name: string, { model, catalog }: Around) =>
  closestName(name, [
    ...[...model.collections, ...model.core].map((one) => `${one.name}.read`),
    ...coreRights.keys(),
    ...namesOfRights(catalog),
  ]);

/** The rights about the same collection as this one, which nobody has. None if there is no such collection. */
function rightsBeside(name: unknown, { model, catalog, report }: Around): readonly string[] {
  const beginning = typeof name === "string" ? name.slice(0, name.lastIndexOf(".") + 1) : "";
  if (collectionNamed(model, beginning.slice(0, -1)) === undefined) {
    return [];
  }
  const actions = namesOfRights(catalog).filter((one) => one.startsWith(beginning));
  return [`${beginning}read`, ...actions].filter(report.mayShow).map(safeValue);
}

export function findRight(name: unknown, { model, catalog }: Pick<Around, "model" | "catalog">): Right | undefined {
  if (typeof name !== "string") {
    return undefined;
  }
  if (coreRights.has(name)) {
    return { name, owners: ["core"], keys: [] };
  }
  const find = (collection: unknown) => collectionNamed(model, collection);
  const read = find(reading.exec(name)?.groups?.name);
  if (read !== undefined) {
    return { name, owners: [read.owner], collection: read, isReading: true, keys: ["where", "fields", "history"] };
  }
  const action = catalog.filter(hasRight).find((one) => one.name === name);
  if (action === undefined) {
    return undefined;
  }
  const dot = name.lastIndexOf(".");
  const verb = name.slice(dot + 1);
  const keys = action.source === "collection" && Object.hasOwn(ofCollection, verb) ? ofCollection[verb] : undefined;
  const { target } = action;
  const collection = find(
    target === undefined ? keys && name.slice(0, dot) : action.input[target]?.settings.collection,
  );
  return collection === undefined
    ? { name, owners: [action.owner], keys: [] }
    : { name, owners: [action.owner, collection.owner], collection, keys: keys ?? ["where", "check"] };
}

// Every grant for reading covers them, and no other one can (rule 9).
const systemFields: Readonly<Record<SystemField, true>> = {
  ...{ id: true, version: true, createdAt: true, createdBy: true, updatedAt: true, updatedBy: true },
};

export const isSystemField = (name: unknown): name is SystemField =>
  typeof name === "string" && Object.hasOwn(systemFields, name);

/** Which fields a grant covers (rule 8). Without a list, those of the owner of the collection, and never one of a plugin. */
function fieldsOf(
  given: unknown,
  collection: AnyCollection,
  {
    place,
    isReading,
    isWritten,
    report,
  }: { readonly place: string; readonly isReading: boolean; readonly isWritten: boolean; readonly report: Report },
): ReadonlySet<string> {
  const all = new Map(("fields" in collection ? collection.fields : []).map((field) => [field.name, field]));
  const keyOf = ({ owner, id }: Ref) => `${owner}.${id}`;
  const namesIn = (list: readonly unknown[], at: string, isExcept: boolean) =>
    Array.from(list, (name, index) => {
      const field = typeof name === "string" ? all.get(name) : undefined;
      if (field !== undefined) {
        return keyOf(field);
      }
      const isSystem = isSystemField(name);
      if (isSystem && (isExcept || !isReading)) {
        const message = isReading
          ? `Every grant for reading shows ${safeValue(name)}.`
          : `Nobody can give or change ${safeValue(name)}.`;
        report(`${at}[${index}]`, message, "take it out.");
      } else if (!isSystem) {
        const message = `${safeText(collection.name)} has no field ${safeValue(name)}.`;
        const fix =
          fixForAdded([collection], name) ??
          'correct the name. One that a plugin added begins with the key of the plugin, such as "csat_skip".';
        report(`${at}[${index}]`, message, fix);
      }
      return undefined;
    }).filter((key) => key !== undefined);
  if (Array.isArray(given)) {
    return new Set(namesIn(given, place, false));
  }
  const entries = entriesOf(given);
  const except = entries?.size === 1 ? entries.get("except") : undefined;
  if (given !== undefined && !Array.isArray(except)) {
    const other = isWritten ? 'an object such as { "except": ["answer"] }' : '`except("<name>")`';
    report(place, "This is no list of fields.", `write a list of names, or ${other}.`);
  }
  const hidden = new Set(Array.isArray(except) ? namesIn(except, `${place}.except`, true) : []);
  const own = [...all.values()].filter(({ owner }) => owner === collection.owner).map(keyOf);
  return new Set(own.filter((key) => !hidden.has(key)));
}
