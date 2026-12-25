// What a route loads before its own code. It has the rights of that code, and only reads.
import { inside, isPlain, type Report } from "@unpublished/actions";
import { type ReadCollection, safeText, type UseService } from "@unpublished/contracts";

export interface KnownLoad {
  readonly name: string;
  /** Parts of the address. */
  readonly params: readonly string[];
  readonly get: (input: object) => unknown;
}
type Place = ReturnType<typeof inside>;

/** What the code of a route gets already. `reply` is a function that the same code imports. */
const taken: readonly string[] = "params query body data use who now run later emit newId reply".split(" ");
const isName = (value: unknown): value is string => typeof value === "string" && /^[a-z][a-zA-Z0-9]*$/u.test(value);
const isTexts = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && Array.from(value).every((one) => typeof one === "string");
const isLoad = (value: unknown): value is KnownLoad =>
  isPlain(value) &&
  "kind" in value &&
  value.kind === "load" &&
  "get" in value &&
  typeof value.get === "function" &&
  "params" in value &&
  isTexts(value.params);

/** `parts` are the placeholders of the address. Absent if the address is wrong: then that is the problem. */
export function readLoads(
  report: Report,
  place: Place,
  { list, parts }: { readonly list: readonly unknown[]; readonly parts: readonly string[] | undefined },
): readonly KnownLoad[] {
  const seen = new Set<string>();
  // Array.from, because a hole in the list is no `load` either.
  return Array.from(list).flatMap((one, index) => {
    const at = { ...place, path: `${place.path}[${index}]`, order: [...place.order, index] };
    if (!isLoad(one)) {
      report.refuse(at, "is nothing that load gave", 'write load("project", { params: ["project"], get: ... })');
      return [];
    }
    if (!isName(one.name)) {
      report.refuse(inside(at, "name", []), "is no name for a value", "take a word such as project");
      return [];
    }
    if (taken.includes(one.name) || seen.has(one.name)) {
      const what = `has the name ${one.name}, which the code of the route has already`;
      report.refuse(at, what, "take another name");
    }
    seen.add(one.name);
    for (const name of one.params.filter((part) => parts?.includes(part) === false)) {
      const what = `needs ${safeText(name)}, which is no part of the address`;
      report.refuse(at, what, "take it out of the list, or write it behind a colon in the address");
    }
    return [{ name: one.name, params: [...one.params], get: (input: object) => one.get(input) }];
  });
}

/** One after the other, in the order of the list. The first one that refuses or throws ends the request. */
export async function loadAll(
  loads: readonly KnownLoad[],
  params: unknown,
  reading: { readonly data: object; readonly use: UseService },
): Promise<Readonly<Record<string, unknown>>> {
  const values = params as Readonly<Record<string, unknown>>;
  const loaded: Record<string, unknown> = {};
  for (const { name, params: names, get } of loads) {
    const own = Object.freeze(Object.fromEntries(names.map((one) => [one, String(values[one])])));
    loaded[name] = await get(Object.freeze({ params: own, ...reading }));
  }
  return loaded;
}

/**
 * One `load` fits many routes, so it cannot know whether its route changes something. Without this, a lock that it asks for
 * would be left out without a word.
 */
export const withoutLock = (collection: ReadCollection): ReadCollection =>
  Object.freeze<ReadCollection>({
    ...collection,
    async get(id, options: Parameters<ReadCollection["get"]>[1] & { readonly lock?: unknown } = {}) {
      if (options.lock) {
        throw new TypeError("A load cannot lock a record. Read it again in the code of the route, with lock.");
      }
      return collection.get(id, options);
    },
  });
