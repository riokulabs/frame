// Reads the definition of one route. It runs no code of the app, and finds every mistake at once.
import {
  checkFields,
  definitionPlace,
  entriesOf,
  type Form,
  inside,
  isPlain,
  type makeCatalog,
  Report,
  readFields,
  readObject,
  toProblems,
} from "@unpublished/actions";
import {
  type CatalogField,
  type EntryProblem,
  type RegistryEntry,
  type RouteDefinition,
  safeText,
} from "@unpublished/contracts";
import { type AddressResult, placeholdersOf, type RouteAddress, readingMethods, readRouteAddress } from "./address.ts";

/** The merged schema of the app. */
export type RoutedModel = Parameters<typeof makeCatalog>[0];

/** A route whose definition has no mistake. */
export interface KnownRoute {
  readonly name: string;
  readonly file: string;
  readonly address: RouteAddress;
  /** Anybody may call it, also without a sign-in. */
  readonly isOpen: boolean;
  /** Only members with one of these. Without it, every member. */
  readonly roles?: readonly string[];
  /** The fields for parts of the address. A placeholder without one is any text. */
  readonly params: Readonly<Record<string, CatalogField>>;
  readonly handle: (input: object) => unknown;
}
export type RouteResult = { readonly route: KnownRoute } | { readonly problems: readonly EntryProblem[] };

type Entry = RegistryEntry<RouteDefinition>;

const forms = {
  from: { expected: '"anyone", or leave it out: then only members may call it', fits: (value) => value === "anyone" },
  roles: {
    expected: "a list with the name of at least one role",
    fits: (value) => Array.isArray(value) && value.length > 0 && value.every((name) => typeof name === "string"),
  },
  params: { expected: "an object with fields", fits: isPlain },
  handle: { expected: "a function", isNeeded: true, fits: (value) => typeof value === "function" },
} satisfies Record<string, Form>;
const formNames = Object.keys(forms);

/** Several values, or a value that has parts of its own. None fits into one part of an address. */
const typesWithParts: readonly string[] = ["money", "zonedDatetime", "period"];

export function readRoute(entry: Entry, model: RoutedModel): RouteResult {
  try {
    return readWritten(entry, model, entry.definition.written);
  } catch {
    return readWritten(entry, model, undefined); // Only a proxy throws here, and that is no definition.
  }
}

function readWritten(entry: Entry, model: RoutedModel, written: unknown): RouteResult {
  const { name, file } = entry;
  const report = new Report([], "The route");
  const place = definitionPlace({ owner: entry.owner, places: [file] }, 0, name);
  const at = (part: keyof typeof forms) => inside(place, part, formNames);
  const result = readRouteAddress(name);
  if (!isPlain(written)) {
    report.refuse(place, "has a wrong form", 'write route("GET /hello/:name", { handle: ... })');
    return { problems: problemsFrom(report, name, result, file) };
  }
  const good = readObject(report, place, written, forms);
  const fields = readFields(report, "input", at("params"), (good.get("params") ?? {}) as object);
  checkFields({ input: fields, output: new Map(), report }, model);
  const address = "address" in result ? result.address : undefined;
  checkParams({ report, fields, address });
  const isOpen = good.has("from");
  checkWhoMayCall({ report, address, isOpen, hasRoles: entriesOf(written)?.has("roles") === true, place: at("roles") });
  const roles = good.get("roles") as readonly string[] | undefined;
  if (report.found.length > 0 || address === undefined) {
    return { problems: problemsFrom(report, name, result, file) };
  }
  const route: KnownRoute = {
    name,
    file,
    address,
    isOpen,
    ...(roles && { roles: [...roles] }),
    params: Object.fromEntries([...fields].map(([field, one]) => [field, one.field])),
    handle: good.get("handle") as KnownRoute["handle"],
  };
  return { route };
}

interface CheckedParams {
  readonly report: Report;
  readonly fields: ReturnType<typeof readFields>;
  /** Absent if it is wrong. The problem of the address says so. */
  readonly address: RouteAddress | undefined;
}

function checkParams({ report, fields, address }: CheckedParams): void {
  const names = address && placeholdersOf(address.parts);
  for (const [name, { place, field }] of fields) {
    if (names?.includes(name) === false) {
      report.refuse(place, "is no part of the address", `write :${name} in the address, or take it out here`);
    } else if (typesWithParts.includes(field.type)) {
      report.refuse(place, "cannot stand in one part of an address", "take a type with a single value");
    }
  }
}

interface WhoMayCall extends Pick<CheckedParams, "report" | "address"> {
  readonly isOpen: boolean;
  readonly hasRoles: boolean;
  /** Where the roles stand, or would stand. */
  readonly place: ReturnType<typeof inside>;
}

function checkWhoMayCall({ report, address, isOpen, hasRoles, place }: WhoMayCall): void {
  if (isOpen && hasRoles) {
    report.refuse(place, 'stands beside "from"', "keep one of them: whoever is not signed in has no role");
  }
  if (address !== undefined && !readingMethods.includes(address.method) && !isOpen && !hasRoles) {
    const what = "is missing. A route with this method may do something outside of the app, and nobody said who may";
    report.refuse(place, what, 'name the roles that may call it, such as roles: ["accountant"]');
  }
}

function problemsFrom(report: Report, name: string, result: AddressResult, file: string): EntryProblem[] {
  const ofAddress = "address" in result ? [] : [problemOfAddress(name, result, file)];
  const others = toProblems(report.found).map(({ message, where, fix }) => ({
    code: "route.invalid",
    message,
    where,
    fix,
  }));
  return [...ofAddress, ...others];
}

const problemOfAddress = (
  name: string,
  { mistake, fix, isTaken }: Exclude<AddressResult, { readonly address: RouteAddress }>,
  file: string,
): EntryProblem => ({
  code: isTaken ? "route.taken" : "route.invalid",
  message: name === "" ? "The route has no address." : `The route ${mistake}.`,
  where: [safeText(file)],
  fix: `${fix}.`,
});
