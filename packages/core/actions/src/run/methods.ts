// The methods of a collection in `ctx.data`: which there are, and those that only find (RFC 27 rules 46 to 50).
import { type Collection, eachOf, type ReadCollection, safeValue } from "@unpublished/contracts";

const methods = [
  ...["get", "find", "page", "each", "findOne", "exists", "count", "sum", "history"],
  ...["create", "update", "delete", "add"],
];

/** Code in JavaScript hears of a method that is not there only when it calls it. */
export function onlyKnown(collection: Collection): Collection {
  return new Proxy(Object.freeze(collection), {
    get(target, key) {
      // JavaScript itself asks for these two, of anything that is returned or written as JSON.
      if (typeof key === "string" && !(key in target) && key !== "then" && key !== "toJSON") {
        const names = [...methods, ...Object.keys(target).filter((name) => !methods.includes(name))];
        const there = `There are ${names.slice(0, -1).join(", ")} and ${names.at(-1)}.`;
        throw new TypeError(`A collection has no ${safeValue(key)}. ${there}`);
      }
      return Reflect.get(target, key);
    },
  });
}

/** Anybody may ask, and `data` decides what they find. */
export const findingOf = (
  own: () => ReadCollection,
  call: <T>(method: string, work: () => Promise<T>) => Promise<T>,
): Omit<ReadCollection, "get"> => ({
  find: (question, options) => call("find", async () => own().find(question, options)),
  page: (question, options) => call("page", async () => own().page(question, options)),
  each: eachOf((question, options) => call("each", async () => own().page(question, options))),
  findOne: (values, options) => call("findOne", async () => own().findOne(values, options)),
  exists: (values) => call("exists", async () => own().exists(values)),
  count: (...which) => call("count", async () => own().count(...which)),
  sum: (...which) => call("sum", async () => own().sum(...which)),
  history: (id, options) => call("history", async () => own().history(id, options)),
});
