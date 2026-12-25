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
  type EntryProblem,
  type RegistryEntry,
  type RouteDefinition,
  type StandardSchema,
  safeText,
} from "@unpublished/contracts";
import { type AddressResult, placeholdersOf, type RouteAddress, readingMethods, readRouteAddress } from "./address.ts";
import type { InputForm, InputPlace, QueryRules } from "./input.ts";

/** The merged schema of the app. */
export type RoutedModel = Parameters<typeof makeCatalog>[0];

/** A route whose definition has no mistake. */
export interface KnownRoute {
  readonly name: string;
  readonly file: string;
  readonly address: RouteAddress;
  /** Anybody may call it, also without a sign-in. */
  readonly isOpen: boolean;
  /** An open one that hears which member of the company is signed in. */
  readonly asksWho: boolean;
  /** Only members with one of these. Without it, every member. */
  readonly roles?: readonly string[];
  /** For the parts of the address. A placeholder without a field is any text. */
  readonly params: InputForm;
  readonly query: QueryRules;
  /** Without it, the route takes no body. */
  readonly body?: InputForm;
  readonly handle: (input: object) => unknown;
}
export type RouteResult = { readonly route: KnownRoute } | { readonly problems: readonly EntryProblem[] };

type Entry = RegistryEntry<RouteDefinition>;

const fieldsOrSchema = "an object with fields, or a schema of another library that follows Standard Schema";
/** That of some libraries is an object of a class, and that of others a function. */
const isSchema = (value: unknown): value is StandardSchema =>
  ((typeof value === "object" && value !== null) || typeof value === "function") && "~standard" in value;
function isFieldsOrSchema(value: unknown): boolean {
  return isPlain(value) || isSchema(value);
}

export const roleNames: Form = {
  expected: "a list with the name of at least one role",
  // Array.from, because `every` leaves out a hole in the list.
  fits: (value) =>
    Array.isArray(value) && value.length > 0 && Array.from(value).every((name) => typeof name === "string"),
};
const forms = {
  from: { expected: '"anyone", or leave it out: then only members may call it', fits: (value) => value === "anyone" },
  roles: roleNames,
  who: {
    expected: '"optional", or leave it out: then the route does not hear who is signed in',
    fits: (value) => value === "optional",
  },
  params: { expected: fieldsOrSchema, fits: isFieldsOrSchema },
  query: { expected: fieldsOrSchema, fits: isFieldsOrSchema },
  otherQuery: {
    expected: '"ignore", or leave it out: then other values are refused',
    fits: (value) => value === "ignore",
  },
  body: { expected: fieldsOrSchema, fits: isFieldsOrSchema },
  handle: { expected: "a function", isNeeded: true, fits: (value) => typeof value === "function" },
} satisfies Record<string, Form>;
const formNames = Object.keys(forms);

/** Several values, or a value that has parts of its own. None fits into one text. */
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
  const address = "address" in result ? result.address : undefined;
  const formOf = (part: InputPlace): InputForm | undefined => {
    const value = good.get(part);
    if (value === undefined || isSchema(value)) {
      return value && { schema: value };
    }
    const fields = readFields(report, "input", at(part), value as object);
    checkFields({ input: fields, output: new Map(), report }, model);
    if (part !== "body") {
      checkTexts({ report, fields, address: part === "params" ? address : undefined });
    }
    return { fields: Object.fromEntries([...fields].map(([field, one]) => [field, one.field])) };
  };
  const [params, query, body] = [formOf("params"), formOf("query"), formOf("body")];
  if (good.has("body") && address?.method === "GET") {
    report.refuse(at("body"), "stands at a route with GET, which has none", "take it out, or use QUERY or POST");
  }
  if (good.has("otherQuery") && query !== undefined && "schema" in query) {
    const what = "stands beside a schema of another library, which decides itself about other values";
    report.refuse(at("otherQuery"), what, "take it out, and let the schema pass them");
  }
  const isOpen = good.has("from");
  checkWhoMayCall({ report, address, isOpen, hasRoles: entriesOf(written)?.has("roles") === true, place: at("roles") });
  if (good.has("who") && address !== undefined && (!isOpen || address.method !== "GET")) {
    const what = "is only for a route with GET that is open to anybody";
    report.refuse(at("who"), what, 'take it out, or write from: "anyone" beside it at a route with GET');
  }
  const roles = good.get("roles") as readonly string[] | undefined;
  if (report.found.length > 0 || address === undefined) {
    return { problems: problemsFrom(report, name, result, file) };
  }
  const route: KnownRoute = {
    name,
    file,
    address,
    isOpen,
    asksWho: good.has("who"),
    ...(roles && { roles: [...roles] }),
    params: params ?? { fields: {} },
    query: { form: query, ignoresOthers: good.has("otherQuery") },
    ...(body && { body }),
    handle: good.get("handle") as KnownRoute["handle"],
  };
  return { route };
}

interface CheckedTexts {
  readonly report: Report;
  readonly fields: ReturnType<typeof readFields>;
  /** Of the fields for its parts. Absent for others, and if it is wrong: the problem of the address says so. */
  readonly address: RouteAddress | undefined;
}

/** Each of these values comes as one text. */
function checkTexts({ report, fields, address }: CheckedTexts): void {
  const names = address && placeholdersOf(address.parts);
  for (const [name, { place, field }] of fields) {
    if (names?.includes(name) === false) {
      report.refuse(place, "is no part of the address", `write :${name} in the address, or take it out here`);
    } else if (typesWithParts.includes(field.type) || field.settings.many === true) {
      report.refuse(place, "cannot stand in an address as one text", "take a type with a single value");
    }
  }
}

interface WhoMayCall extends Pick<CheckedTexts, "report" | "address"> {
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
