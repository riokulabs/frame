// A route with `writes` is an action with an address. This makes the definition of that action, so rights, hooks and the
// history know it like any other.
import { entriesOf, isPlain } from "@unpublished/actions";
import { type RegistryEntry, type RouteDefinition, readRounds, text } from "@unpublished/contracts";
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
    input: inputOf(entry, written),
    output: {},
    risk: "risky",
    ...Object.fromEntries(own.map((one) => [one, written.get(one)])),
    ...(written.has("rounds") && { rounds: readRounds(written.get("rounds")).rounds }),
    run() {
      throw new TypeError("This action runs only at the address of its route.");
    },
  };
  return [{ ...entry, kind: "action", name, definition }];
}

/** Such a body goes to the code of the route, and is no part of what the action checks. */
const isUnchecked = (fields: unknown) => isPlain(fields) && "isUnchecked" in fields;

/** All three parts together. A part of the address that the route does not describe is a text. */
function inputOf({ name, definition }: RegistryEntry<RouteDefinition>, written: ReadonlyMap<string, unknown>): object {
  const read = readRouteAddress(name, definition.kind === "replace");
  const placeholders = "address" in read ? placeholdersOf(read.address.parts) : [];
  return Object.assign(
    Object.fromEntries(placeholders.map((one) => [one, text({ required: true })])),
    ...parts.map((part) => written.get(part)).filter((fields) => isPlain(fields) && !isUnchecked(fields)),
  );
}
