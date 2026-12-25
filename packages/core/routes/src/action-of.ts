// A route with `writes` is an action with an address. This makes the definition of that action, so rights, hooks and the
// history know it like any other.
import { entriesOf, isPlain } from "@unpublished/actions";
import { type RegistryEntry, type RouteDefinition, text } from "@unpublished/contracts";
import { placeholdersOf, readRouteAddress } from "./address.ts";

const parts = ["params", "query", "body"];

/** Whatever is wrong in the route is left out here: the check of the route says it. */
export function actionOf(entry: RegistryEntry<RouteDefinition>): readonly RegistryEntry[] {
  const written = entriesOf(entry.definition.written);
  const name = written?.get("action");
  if (typeof name !== "string" || !Array.isArray(written?.get("writes"))) {
    return [];
  }
  const own = ["writes", "runsAs", "calls", "emits", "later"].filter((one) => written.has(one));
  const definition = {
    kind: "action",
    name,
    summary: entry.name,
    input: inputOf(entry.name, written),
    output: {},
    risk: "risky",
    ...Object.fromEntries(own.map((one) => [one, written.get(one)])),
    run() {
      throw new TypeError("This action runs only at the address of its route.");
    },
  };
  return [{ ...entry, kind: "action", name, definition }];
}

/** A body that nobody checks is one field: the JSON of all of it. */
const isUnchecked = (fields: unknown) => isPlain(fields) && "isUnchecked" in fields;

/** All three parts together. A part of the address that the route does not describe is a text. */
function inputOf(address: string, written: ReadonlyMap<string, unknown>): object {
  const read = readRouteAddress(address);
  const placeholders = "address" in read ? placeholdersOf(read.address.parts) : [];
  return Object.assign(
    Object.fromEntries(placeholders.map((name) => [name, text({ required: true })])),
    ...parts
      .map((part) => written.get(part))
      .map((fields) => (isUnchecked(fields) ? { body: text({ required: true }) } : fields))
      .filter((fields) => isPlain(fields)),
  );
}
