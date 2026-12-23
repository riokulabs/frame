// What other programs rely on: the file `api.json`, and which change would break one of them (RFC 37 rules 35 to 37).
import {
  type CatalogAction,
  type CatalogField,
  type DescribedCollection,
  type DescribedField,
  readJson,
  safeText,
  safeValue,
  writeJson,
} from "@unpublished/contracts";

export interface Contract {
  readonly form: 1;
  readonly actions: readonly CatalogAction[];
  readonly collections: readonly DescribedCollection[];
  /** By the key of the edge: the names of actions, and `<collection>.read`. */
  readonly offers: Readonly<Record<string, readonly string[]>>;
}
export type ContractRead =
  | { readonly ok: true; readonly contract: Contract }
  /** What is wrong with the file. It shows nothing from it. */
  | { readonly ok: false; readonly message: string };
export interface Break {
  /** The app, or the key of the plugin whose action, collection or edge it is. */
  readonly owner: string;
  readonly message: string;
}

const byName = (a: string, b: string) => (a < b ? -1 : 1);
const sortedByName = <T extends { readonly name: string }>(all: readonly T[]) =>
  all.toSorted((a, b) => byName(a.name, b.name));

/** The same app gives the same text, in whatever order its files were read. */
export function contractText({ actions, collections, offers }: Omit<Contract, "form">): string {
  const sortedOffers = Object.entries(offers).map(([edge, names]) => [edge, names.toSorted(byName)] as const);
  return writeJson({
    form: 1,
    actions: sortedByName(actions),
    collections: sortedByName(collections),
    offers: Object.fromEntries(sortedOffers),
  });
}

/** More levels than a field with a default needs. */
const maximumDepth = 12;

type Fits = (value: unknown) => boolean;
const isText: Fits = (value) => typeof value === "string";
const isBoolean: Fits = (value) => typeof value === "boolean";
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isListOf = (fits: Fits) => (value: unknown) => Array.isArray(value) && value.every(fits);
const isRecordOf = (fits: Fits) => (value: unknown) => isObject(value) && Object.values(value).every(fits);
/** Only the names that are compared. Others may stand beside them. */
const has = (names: Readonly<Record<string, Fits>>) => (value: unknown) =>
  isObject(value) && Object.entries(names).every(([name, fits]) => fits(ownValue(value, name)));
const orAbsent = (fits: Fits) => (value: unknown) => value === undefined || fits(value);
const isNumber: Fits = (value) => typeof value === "number";

const limits = ["max", "min", "precision", "scale", "maxSize"];
const lists = ["options", "kinds", "states"];
const settings = has({
  ...Object.fromEntries(limits.map((name) => [name, orAbsent(isNumber)])),
  ...Object.fromEntries(lists.map((name) => [name, orAbsent(isListOf(isText))])),
});
const field = { type: isText, settings, required: isBoolean, nullable: isBoolean, notEmpty: isBoolean };
const fields = isRecordOf(has(field));
const wholeFile: Readonly<Record<string, Fits>> = {
  actions: isListOf(
    has({
      ...{ name: isText, owner: isText, input: fields, output: fields },
      ...{ target: orAbsent(isText), takesVersion: isBoolean },
    }),
  ),
  collections: isListOf(
    has({
      ...{ name: isText, owner: isText, plural: isText },
      fields: isRecordOf(has({ ...field, personal: isBoolean, compares: isListOf(isText), sorts: isBoolean })),
    }),
  ),
  offers: isRecordOf(isListOf(isText)),
};

/** A file that is not whole is refused. Otherwise a merge in Git that lost a part would hide a change. */
export function readContract(bytes: Uint8Array): ContractRead {
  const read = readJson(bytes, maximumDepth);
  if (!read.ok) {
    return { ok: false, message: `It cannot be read as JSON: see line ${read.line}, column ${read.column}.` };
  }
  const { value, repeated } = read;
  if (repeated.length > 0) {
    return { ok: false, message: "A name stands twice in the same object." };
  }
  if (!isObject(value) || ownValue(value, "form") !== 1) {
    return { ok: false, message: 'It has to hold an object with "form": 1.' };
  }
  const wrong = Object.keys(wholeFile).find((name) => wholeFile[name]?.(ownValue(value, name)) !== true);
  if (wrong !== undefined) {
    return { ok: false, message: `"${wrong}" is missing, or something in it does not have the form that it needs.` };
  }
  const contract = value as unknown as Contract;
  const names = [...contract.actions.map(({ name }) => name), ...contract.collections.map(readingOf)];
  if (new Set(names).size < names.length) {
    return { ok: false, message: "An action or a collection stands in it twice." };
  }
  return Object.values(contract.offers)
    .flat()
    .every((name) => names.includes(name))
    ? { ok: true, contract }
    : { ok: false, message: '"offers" names something that the file does not describe.' };
}

const ownValue = <T>(values: Readonly<Record<string, T>>, name: string): T | undefined =>
  Object.hasOwn(values, name) ? values[name] : undefined;
const readingOf = ({ name }: { readonly name: string }) => `${name}.read`;

/** All that would break a program that relies on what was accepted. What no edge offers is not looked at. */
export function breaksOf(accepted: Contract, found: Contract): Break[] {
  const offered = (contract: Contract, edge: string) => ownValue(contract.offers, edge) ?? [];
  const gone = Object.keys(accepted.offers).flatMap((edge) =>
    offered(accepted, edge)
      .filter((name) => !offered(found, edge).includes(name))
      .map((name) => ({
        owner: ownerOf(accepted, name) ?? edge,
        message: `${safeText(edge)} no longer offers ${safeValue(name)}.`,
      })),
  );
  const kept = new Set(
    Object.keys(accepted.offers).flatMap((edge) =>
      offered(accepted, edge).filter((name) => offered(found, edge).includes(name)),
    ),
  );
  const collections = pairs(accepted.collections, found.collections).flatMap(([before, now]) => {
    const isOffered = [...kept].some((name) => name.slice(0, name.lastIndexOf(".")) === before.name);
    if (isOffered && before.plural !== now.plural) {
      return about(before, ["has another plural, so its address is another one"]);
    }
    return kept.has(readingOf(before)) ? about(before, inRecord(before, now)) : [];
  });
  const actions = pairs(accepted.actions, found.actions)
    .filter(([{ name }]) => kept.has(name))
    .flatMap(([before, now]) => about(before, inAction(before, now)));
  return [...gone, ...collections, ...actions];
}

const ownerOf = ({ actions, collections }: Contract, offer: string): string | undefined =>
  (actions.find(({ name }) => name === offer) ?? collections.find((one) => readingOf(one) === offer))?.owner;

const about = ({ name, owner }: { readonly name: string; readonly owner: string }, changes: readonly string[]) =>
  changes.map((change) => ({ owner, message: `${safeValue(name)} ${change}.` }));

const pairs = <T extends { readonly name: string }>(before: readonly T[], now: readonly T[]): [before: T, now: T][] => {
  const byItsName = new Map(now.map((one) => [one.name, one]));
  return sortedByName(before).flatMap((one) => {
    const other = byItsName.get(one.name);
    return other === undefined ? [] : [[one, other]];
  });
};

function inAction(before: CatalogAction, now: CatalogAction): string[] {
  if (before.target !== now.target) {
    return ["has another field for its target, so it is called in another way"];
  }
  const added = Object.entries(now.input).filter(
    ([name, { required }]) => required && !Object.hasOwn(before.input, name),
  );
  return [
    ...(before.takesVersion === now.takesVersion
      ? []
      : [now.takesVersion ? "now takes a version" : "no longer takes a version"]),
    ...inFields("the input", before.input, now.input, inInput),
    ...added.map(([name]) => `now needs the input ${safeValue(name)}`),
    ...inFields("the output", before.output, now.output, inOutput),
  ];
}

const inRecord = (before: DescribedCollection, now: DescribedCollection) =>
  inFields("the field", before.fields, now.fields, (one, other) => [
    ...inOutput(one, other),
    ...inQuestion(one, other),
  ]);

/** Each says what is new about a field that is still there. */
function inFields<T extends CatalogField>(
  what: string,
  before: Readonly<Record<string, T>>,
  now: Readonly<Record<string, T>>,
  changesOf: (before: T, now: T) => string[],
): string[] {
  return Object.keys(before)
    .toSorted(byName)
    .flatMap((name) => {
      const [one, other] = [ownValue(before, name), ownValue(now, name)];
      if (one === undefined || other === undefined) {
        return [`no longer has ${what} ${safeValue(name)}`];
      }
      const changes = isSameType(one, other) ? changesOf(one, other) : ["has another type"];
      return changes.map((change) => `has changed: ${what} ${safeValue(name)} ${change}`);
    });
}

/** An ID of another collection, several in place of one, and a state of another field are other types too. */
const isSameType = (before: CatalogField, now: CatalogField): boolean =>
  before.type === now.type &&
  ["collection", "field"].every((name) => before.settings[name] === now.settings[name]) &&
  (before.settings["many"] === true) === (now.settings["many"] === true);

function inInput(before: CatalogField, now: CatalogField): string[] {
  const lost = lists.flatMap((name) => {
    const left = textsOf(now, name);
    return textsOf(before, name).filter((one) => !left.includes(one));
  });
  return [
    ...(isNarrower(before, now) ? ["has a narrower limit"] : []),
    ...lost.map((one) => `no longer takes ${safeValue(one)}`),
    ...(before.nullable && !now.nullable ? ["no longer takes null"] : []),
    ...(!before.notEmpty && now.notEmpty ? ["no longer takes an empty value"] : []),
    ...(!before.required && now.required ? ["is now required"] : []),
  ];
}

function inOutput(before: CatalogField, now: CatalogField): string[] {
  // A state is one of its states, as a choice is one of its options.
  const possible = (one: CatalogField) => [...textsOf(one, "options"), ...textsOf(one, "states")];
  const known = possible(before);
  const isAlways = ({ required, nullable }: CatalogField) => required && !nullable;
  return [
    ...possible(now)
      .filter((one) => !known.includes(one))
      .map((one) => `can now be ${safeValue(one)}`),
    ...(isAlways(before) && !isAlways(now) ? ["was always there, and can now be empty"] : []),
  ];
}

function inQuestion(before: DescribedField, now: DescribedField): string[] {
  // A money needs a document in any case (rule 19).
  const stoodInFilter = !before.personal && before.type !== "money" && before.compares.length > 0;
  return [
    ...before.compares
      .filter((one) => !now.compares.includes(one))
      .map((one) => `can no longer be compared with ${safeValue(one)}`),
    ...(before.sorts && !now.sorts ? ["has no order any more"] : []),
    ...(stoodInFilter && now.personal ? ["is now personal, so it cannot stand in a filter"] : []),
  ];
}

/** Without a limit, everything passes. */
function isNarrower(before: CatalogField, now: CatalogField): boolean {
  const limit = ({ settings: all }: CatalogField, name: string, without: number) =>
    typeof all[name] === "number" ? all[name] : without;
  const inFront = (one: CatalogField) => limit(one, "precision", Infinity) - limit(one, "scale", 0);
  return (
    ["max", "maxSize", "scale"].some((name) => limit(now, name, Infinity) < limit(before, name, Infinity)) ||
    limit(now, "min", -Infinity) > limit(before, "min", -Infinity) ||
    inFront(now) < inFront(before)
  );
}

const textsOf = ({ settings: all }: CatalogField, name: string): readonly string[] =>
  Array.isArray(all[name]) ? (all[name] as readonly string[]) : [];
