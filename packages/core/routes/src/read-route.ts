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
  readRoundsAt,
  roundsForm,
  toProblems,
} from "@unpublished/actions";
import {
  type EntryProblem,
  type RegistryEntry,
  type Rounds,
  type RouteDefinition,
  type StandardSchema,
  safeText,
} from "@unpublished/contracts";
import { type AddressResult, placeholdersOf, type RouteAddress, readingMethods, readRouteAddress } from "./address.ts";
import type { InputForm, InputPlace, QueryRules } from "./input.ts";
import { limitForm, type RequestLimit, readRequestLimit } from "./limits/limits.ts";
import { type KnownLoad, readLoads } from "./load.ts";
import { isSignedBy, type KnownSigned, ofMessage, readSigned } from "./signed/signed.ts";

/** The merged schema of the app. */
export type RoutedModel = Parameters<typeof makeCatalog>[0];

/** A route whose definition has no mistake. */
export interface KnownRoute {
  readonly name: string;
  readonly file: string;
  /** The key of the plugin that brings it. Absent for a route of the app. */
  readonly plugin?: string;
  readonly address: RouteAddress;
  /** Anybody may call it, also without a sign-in. */
  readonly isOpen: boolean;
  /** It stands in the place of a route of a plugin. */
  readonly replaces?: true;
  /** An open one for messages that somebody has signed. */
  readonly signed?: KnownSigned;
  /** An open one that hears which member of the company is signed in. */
  readonly asksWho: boolean;
  /** Only members with one of these. Without it, every member. */
  readonly roles?: readonly string[];
  readonly limit?: RequestLimit;
  /** For the parts of the address. A placeholder without a field is any text. */
  readonly params: InputForm;
  readonly query: QueryRules;
  /** Without it, the route takes no body. */
  readonly body?: InputForm;
  /** What runs before `handle` and gives it more. Absent for a route without any. */
  readonly loads?: readonly KnownLoad[];
  readonly handle: (input: object) => unknown;
  /** The role that reads in place of the caller. With `writes`, the action has it. */
  readonly runsAs?: string;
  /** How its code rounds. With `writes`, the action has the same. */
  readonly rounds: Rounds;
  /** With `writes`: the action that it is. */
  readonly action?: string;
}
/** An open one that saves, for people of whom nobody knows who they are. A signed message is none of these. */
export const isOpenChange = ({ isOpen, signed, action }: Pick<KnownRoute, "isOpen" | "signed" | "action">): boolean =>
  isOpen && signed === undefined && action !== undefined;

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
  fits: (value) => Array.isArray(value) && value.length > 0 && Array.from(value).every(isText),
};
function isText(value: unknown): value is string {
  return typeof value === "string";
}

export const limitText: Form = { expected: limitForm, fits: (value) => readRequestLimit(value) !== undefined };
const forms = {
  from: {
    expected: '"anyone" or what signed gives, or leave it out: then only members may call it',
    fits: (value) => value === "anyone" || isSignedBy(value),
  },
  ignore: ofMessage("a function that says whether nobody needs this message"),
  workspace: ofMessage("a function that gives the ID of the company"),
  once: {
    expected: "a function that gives the ID of the message, or false",
    fits: (value) => value === false || typeof value === "function",
  },
  roles: roleNames,
  limit: limitText,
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
  // Whoever checks the actions of the app looks into these six.
  writes: { expected: "a list of collections or fields", fits: Array.isArray },
  action: { expected: 'the name of an action, such as "invoice.send"', fits: isText },
  runsAs: { expected: "the name of a role", fits: isText },
  calls: { expected: "a list of actions", fits: Array.isArray },
  emits: { expected: "a list of events", fits: Array.isArray },
  rounds: roundsForm,
  load: { expected: "a list of what load gave", fits: Array.isArray },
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

const isReplacing = ({ definition }: Entry) => definition.kind === "replace";
const inPlaceOf = (entry: Entry) => (isReplacing(entry) ? { replaces: true as const } : {});
const ofPlugin = ({ owner }: Entry) => (owner === "app" ? {} : { plugin: owner });

function readWritten(entry: Entry, model: RoutedModel, written: unknown): RouteResult {
  const { name, file } = entry;
  const report = new Report([], "The route");
  const place = definitionPlace({ owner: entry.owner, places: [file] }, 0, name);
  const at = (part: keyof typeof forms) => inside(place, part, formNames);
  const result = readRouteAddress(name, isReplacing(entry));
  if (!isPlain(written)) {
    report.refuse(place, "has a wrong form", 'write route("GET /hello/:name", { handle: ... })');
    return { problems: problemsFrom(report, name, result, file) };
  }
  const good = readObject(report, place, written, forms);
  const address = "address" in result ? result.address : undefined;
  const formOf = (part: InputPlace): InputForm | undefined => {
    const value = good.get(part);
    if (value === undefined || isSchema(value)) {
      return value && { schema: value, ...("isUnchecked" in value && { isUnchecked: true }) };
    }
    const fields = readFields(report, "input", at(part), value as object);
    checkFields({ input: fields, output: new Map(), report }, model);
    if (!good.has("writes") && !good.has("runsAs")) {
      refuseAsRole(report, fields); // With `writes`, the check of the action says so.
    }
    if (part !== "body") {
      checkTexts({ report, fields, address: part === "params" ? address : undefined });
    }
    return { fields: Object.fromEntries([...fields].map(([field, one]) => [field, one.field])) };
  };
  const [params, query, body] = [formOf("params"), formOf("query"), formOf("body")];
  const isOpen = good.has("from");
  const asWritten = { report, address, good, at, parts: { params, query, body }, isOfPlugin: entry.owner !== "app" };
  const signed = readSigned({ ...asWritten, body });
  checkParts(asWritten);
  checkChange(asWritten);
  checkNamesRecords(asWritten);
  const has = (part: string) => entriesOf(written)?.has(part) === true;
  const mayCall = { report, address, isOpen, hasRoles: has("roles"), isChange: has("writes"), place: at("roles") };
  if (entry.owner === "app") {
    checkWhoMayCall(mayCall);
  } else {
    checkOfPlugin({ ...mayCall, writes: at("writes") });
  }
  const loads = readLoads(report, at("load"), {
    list: (good.get("load") ?? []) as readonly unknown[],
    parts: address === undefined ? undefined : placeholdersOf(address.parts),
  });
  const rounds = readRoundsAt(report, at("rounds"), good.get("rounds"));
  const roles = good.get("roles") as readonly string[] | undefined;
  if (report.found.length > 0 || address === undefined) {
    return { problems: problemsFrom(report, name, result, file) };
  }
  const route: KnownRoute = {
    name,
    file,
    address,
    isOpen,
    ...(signed && { signed }),
    asksWho: good.has("who"),
    ...inPlaceOf(entry),
    ...ofPlugin(entry),
    ...(roles && { roles: [...roles] }),
    ...limitIn(good.get("limit")),
    params: params ?? { fields: {} },
    query: { form: query, ignoresOthers: good.has("otherQuery") },
    ...(body && { body }),
    ...(loads.length > 0 && { loads }),
    rounds,
    handle: good.get("handle") as KnownRoute["handle"],
    ...(good.has("writes") && { action: String(good.get("action")) }),
    ...(good.has("runsAs") && { runsAs: String(good.get("runsAs")) }),
  };
  return { route };
}

export interface WrittenRoute {
  readonly report: Report;
  readonly address: RouteAddress | undefined;
  readonly good: ReadonlyMap<string, unknown>;
  readonly at: (part: keyof typeof forms) => ReturnType<typeof inside>;
  readonly parts: Readonly<Record<InputPlace, InputForm | undefined>>;
  readonly isOfPlugin: boolean;
}

/** What cannot stand beside each other. */
function checkParts({ report, address, good, at, parts: { query } }: WrittenRoute): void {
  if (good.has("body") && address?.method === "GET") {
    report.refuse(at("body"), "stands at a route with GET, which has none", "take it out, or use QUERY or POST");
  }
  if (good.has("otherQuery") && query !== undefined && "schema" in query) {
    const what = "stands beside a schema of another library, which decides itself about other values";
    report.refuse(at("otherQuery"), what, "take it out, and let the schema pass them");
  }
  if (good.has("who") && address !== undefined && (!good.has("from") || address.method !== "GET")) {
    const what = "is only for a route with GET that is open to anybody";
    report.refuse(at("who"), what, 'take it out, or write from: "anyone" beside it at a route with GET');
  }
}

/** What only a route that changes records can have, and what such a route cannot be. */
function checkChange({ report, address, good, at, parts, isOfPlugin }: WrittenRoute): void {
  if (!good.has("writes")) {
    for (const part of (["action", "calls", "emits"] as const).filter((name) => good.has(name))) {
      report.refuse(
        at(part),
        "is only for a route that changes records",
        'take it out, or write what it changes in "writes"',
      );
    }
    return;
  }
  if (!good.has("action")) {
    report.refuse(at("action"), "is missing", 'give the change a name, such as action: "invoice.send". Roles use it');
  }
  if (good.get("from") === "anyone") {
    checkOpenChange({ report, good, at, isOfPlugin });
  }
  if (address !== undefined && readingMethods.includes(address.method)) {
    const fix = "take POST, PUT, PATCH or DELETE. A browser or a cache may repeat a request that only reads";
    report.refuse(at("writes"), `stands at a route with ${address.method}`, fix);
  }
  checkNames({ report, address, at, parts });
}

/** Nobody knows who sends it. So the route itself says with which rights it saves, and how often one sender may do it. */
function checkOpenChange({ report, good, at, isOfPlugin }: Omit<WrittenRoute, "address" | "parts">): void {
  if (isOfPlugin) {
    const fix =
      "take one of them out: this cannot be done yet. An app that opens a route for reading has not agreed to more";
    report.refuse(at("writes"), "stands at a route of a plugin that is open to anybody", fix);
    return;
  }
  if (!good.has("runsAs")) {
    const fix = 'name a role with few rights, such as runsAs: "booking-form", and allow the action in it';
    report.refuse(at("runsAs"), "is missing. Nobody is signed in here, so a role has to have the right to save", fix);
  }
  if (!good.has("limit")) {
    const fix = 'say how often one sender may do it, such as limit: "30 per hour"';
    report.refuse(at("limit"), "is missing. Anybody could save here as often as they like", fix);
  }
}

/**
 * A record that the caller names has to be there for the caller too, and only `id()` says that something names one. So
 * everything that comes in has to be described. Otherwise the role would read what is hidden from them, without a word.
 */
function checkNamesRecords({ report, address, good, at, parts }: WrittenRoute): void {
  if (!good.has("runsAs") || good.has("writes") || good.has("from")) {
    return; // An action has the same checks of its own, and an open route has no caller.
  }
  for (const place of ["params", "query", "body"] as const) {
    const form = parts[place] ?? { fields: {} };
    if ("schema" in form) {
      const fix = 'write the fields with the types of the framework, such as id("project")';
      report.refuse(at(place), "is a schema of another library, and nobody knows which records it names", fix);
    } else if (place === "params" && address) {
      const names = placeholdersOf(address.parts);
      for (const name of names.filter((one) => !Object.hasOwn(form.fields, one))) {
        const fix = `write params: { ${name}: id("project") } if it names a record, or string() if it names none`;
        report.refuse(inside(at("params"), name, names), "is missing, and the route reads as a role", fix);
      }
    }
  }
}

/** Nothing for a schema of another library. A body that nobody checks is no part of the action. */
function fieldNamesOf(form: InputForm = { fields: {} }): readonly string[] | undefined {
  if ("fields" in form) {
    return Object.keys(form.fields);
  }
  return form.isUnchecked ? [] : undefined;
}

/** All parts together are the input of the action, so a name can stand in one of them. */
function checkNames({ report, address, at, parts }: Omit<WrittenRoute, "good" | "isOfPlugin">): void {
  const known = new Map<string, InputPlace>();
  for (const place of ["params", "query", "body"] as const) {
    const fields = fieldNamesOf(parts[place]);
    if (fields === undefined) {
      const fix = "write the fields with the types of the framework, such as string()";
      report.refuse(at(place), "is a schema of another library, and that cannot stand beside writes yet", fix);
      continue;
    }
    const inAddress = place === "params" && address ? placeholdersOf(address.parts) : [];
    const names = [...new Set([...fields, ...inAddress])];
    for (const name of names) {
      const other = known.get(name);
      if (other !== undefined) {
        const what = `has the same name as one in ${other}`;
        report.refuse(inside(at(place), name, names), what, "give one of them another name");
      }
      known.set(name, place);
    }
  }
}

export function limitIn(text: unknown): { readonly limit?: RequestLimit } {
  const limit = readRequestLimit(text);
  return limit === undefined ? {} : { limit };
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

/** Without a role, nobody else could read the record. */
function refuseAsRole(report: Report, fields: ReturnType<typeof readFields>): void {
  for (const { place, field } of fields.values()) {
    if (field.settings.asRole === true) {
      report.refuse(place, "says asRole, and the route has no role", "take asRole out, or write runsAs");
    }
  }
}

interface WhoMayCall extends Pick<CheckedTexts, "report" | "address"> {
  readonly isOpen: boolean;
  readonly hasRoles: boolean;
  /** Then a role has to allow its action. */
  readonly isChange: boolean;
  /** Where the roles stand, or would stand. */
  readonly place: ReturnType<typeof inside>;
}

/** It does not know the roles of the app. So the app says who may call it, with a rule around it or by the right to its action. */
function checkOfPlugin({ report, address, isOpen, hasRoles, isChange, place, writes }: OfPlugin): void {
  if (hasRoles) {
    const fix = "take it out. The app can write a rule around the address of the route";
    report.refuse(place, "stands in a plugin, which does not know the roles of the app", fix);
  }
  if (address !== undefined && !readingMethods.includes(address.method) && !isOpen && !isChange) {
    const what = "is missing. A route with this method may do something outside of the app, and nobody said who may";
    report.refuse(writes, what, "name its action and what it writes, also if the list is empty");
  }
}
interface OfPlugin extends WhoMayCall {
  readonly writes: ReturnType<typeof inside>;
}

function checkWhoMayCall({ report, address, isOpen, hasRoles, isChange, place }: WhoMayCall): void {
  if (isOpen && hasRoles) {
    report.refuse(place, 'stands beside "from"', "keep one of them: whoever is not signed in has no role");
  }
  if (address !== undefined && !readingMethods.includes(address.method) && !isOpen && !hasRoles && !isChange) {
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

export const problemOfAddress = (
  name: string,
  { mistake, fix, isTaken }: Exclude<AddressResult, { readonly address: RouteAddress }>,
  file: string,
): EntryProblem => ({
  code: isTaken ? "route.taken" : "route.invalid",
  message: name === "" ? "The route has no address." : `The route ${mistake}.`,
  where: [safeText(file)],
  fix: `${fix}.`,
});
