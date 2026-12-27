// A collection whose reading is off is closed for every question: nothing goes over a relation to it (RFC 37 rule 7).
import type { Described, Failure } from "@unpublished/sdk";

type Values = Readonly<Record<string, unknown>>;

export interface Opened {
  readonly question: Values;
  /** Gives a failure of `find` with the names that were asked for. */
  restore(failure: Failure): Failure;
}

const isObject = (value: unknown): value is Values =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** No name in a model begins with a digit. */
const nowhere = (name: string) => `0${name}`;

/**
 * Asks for a name that is nowhere in place of a relation to a closed collection. So `find` itself refuses it, in the
 * same words and after the same rights as a relation that does not exist. It goes through all levels without calling
 * itself, so no depth can hurt.
 */
export function withoutClosed(
  { collections }: Pick<Described, "collections">,
  isClosed: (collection: string) => boolean,
  { from, question }: { readonly from: string; readonly question: Values },
): Opened {
  const renamed = new Set<string>();
  const rename = (name: string) => {
    renamed.add(name);
    return nowhere(name);
  };
  const byName = new Map(collections.map((one) => [one.name, one]));
  const relationsOf = relationsIn(collections);
  /** An own field with an order comes before one behind a relation, as in `find`. */
  const goesOver = (name: string, collection: string): boolean => {
    const own = byName.get(collection)?.fields ?? {};
    return [...relationsOf(collection)].some(([relation, target]) => {
      const behind = name.startsWith(`${relation}.`) ? name.slice(relation.length + 1) : undefined;
      const { [behind ?? ""]: field } = byName.get(target)?.fields ?? {};
      const isOwn = Object.hasOwn(own, name) && own[name]?.sorts === true && field?.sorts !== true;
      return behind !== undefined && isClosed(target) && !isOwn;
    });
  };
  const sortIn = (sort: unknown, collection: string): unknown =>
    Array.isArray(sort)
      ? sort.map((entry: unknown) => {
          const [, minus = "", name = ""] = (typeof entry === "string" && /^(-?)(.*)$/s.exec(entry)) || [];
          // Its place is a number, so nothing has to be restored.
          return goesOver(name, collection) ? minus + nowhere(name) : entry;
        })
      : sort;

  const whole: Record<string, unknown> = { ...question };
  const open = [{ inside: whole, collection: from }];
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    const { inside, collection } = next;
    if (Object.hasOwn(inside, "sort")) {
      inside["sort"] = sortIn(inside["sort"], collection);
    }
    const { include } = inside;
    if (!isObject(include)) {
      continue;
    }
    const relations = relationsOf(collection);
    inside["include"] = Object.fromEntries(
      Object.entries(include).map(([name, below]) => {
        const target = relations.get(name);
        if (target === undefined || !isObject(below)) {
          return [target !== undefined && isClosed(target) ? rename(name) : name, below];
        }
        const copy = { ...below };
        open.push({ inside: copy, collection: target });
        return [isClosed(target) ? rename(name) : name, copy];
      }),
    );
  }
  const restored = (text: string) =>
    [...renamed].reduce(
      (now, name) => now.replaceAll(`.${nowhere(name)}`, `.${name}`).replaceAll(`["${nowhere(name)}`, `["${name}`),
      text,
    );
  return { question: whole, restore: (failure) => inTexts(failure, restored) };
}

/** The names of the relations of a collection, each with the collection that it leads to. */
function relationsIn(collections: Described["collections"]): (name: string) => ReadonlyMap<string, string> {
  const known = new Map(
    collections.map(({ name, relations }) => [
      name,
      new Map(Object.entries(relations).map(([relation, { collection }]) => [relation, collection])),
    ]),
  );
  // The core is not described. All its relations lead here from others, and are called like these and their field.
  for (const { name: from, relations } of collections) {
    for (const [field, { collection, single, several = false }] of Object.entries(relations)) {
      const isOwn = single || (several && !field.startsWith(`${collection}.`));
      if (isOwn && !collections.some(({ name }) => name === collection)) {
        const there = known.get(collection) ?? new Map<string, string>();
        known.set(collection, there.set(`${from}.${field}`, from));
      }
    }
  }
  return (name) => known.get(name) ?? new Map();
}

/** Every text in it, also in lists and objects. */
function inTexts<T>(value: T, change: (text: string) => string): T {
  if (typeof value === "string") {
    return change(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((one: unknown) => inTexts(one, change)) as T;
  }
  return isObject(value)
    ? (Object.fromEntries(Object.entries(value).map(([key, one]) => [key, inTexts(one, change)])) as T)
    : value;
}
