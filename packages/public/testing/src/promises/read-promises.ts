// Reads what the package that declares a capability promises (RFC 12 rules 1 to 5, and 7 for these).
import { join } from "node:path";
import { type JsonPlace, readJson, safeText, safeValue } from "@unpublished/contracts";
import {
  checkFile,
  type FileFault,
  isCapabilityName,
  isModulePath,
  type OrdinaryRead,
  readOrdinary,
} from "@unpublished/kernel";
import semver from "semver";
import type { ContractProblem } from "../report.ts";

export interface Since {
  readonly name: string;
  readonly since: string;
}
export interface Declared {
  readonly package: string;
  readonly version: string;
  readonly capability: string;
  /** Both in the order of the file. */
  readonly operations: readonly Since[];
  readonly promises: readonly Since[];
  /** Absent when there are no promises. */
  readonly module?: string;
}
export type PromisesRead =
  | { readonly ok: true; readonly declared: Declared }
  /** `capability` is there when it can be read, whatever else is wrong. */
  | { readonly ok: false; readonly capability?: string; readonly problems: readonly ContractProblem[] };

/** `name` is the one under which the package was found. */
export interface Package {
  readonly name: string;
  readonly folder: string;
}
interface Fault {
  readonly message: string;
  readonly fix: string;
  /** The module, when the fault is in it and not in the file of promises. */
  readonly file?: string;
}
type Content = Readonly<Record<string, unknown>>;

export const fileName = "capability.manifest.json";
const maximumDepth = 20;
const promiseName = /^[a-z][a-z0-9-]{0,39}$/;
const release = /^\d+\.\d+\.\d+$/;

export const isObject = (value: unknown): value is Content =>
  typeof value === "object" && value !== null && !Array.isArray(value);

interface Entry {
  /** What to write there. */
  readonly expected: string;
  fits(value: unknown): boolean;
}
const versions = (what: string, example: string): Entry => ({
  expected: `an object with a version for each ${what}, such as { "${example}": "1.0.0" }`,
  fits: isObject,
});
const entries = {
  format: { expected: '"format": 1', fits: (value) => value === 1 },
  capability: {
    expected: 'the name of the capability, such as "comm.notify"',
    fits: (value) => typeof value === "string" && isCapabilityName(value),
  },
  operations: versions("operation", "send"),
  promises: versions("promise", "answer"),
  module: { expected: 'the path of the code with the promises, such as "./dist/promises.js"', fits: isModulePath },
} satisfies Record<string, Entry>;
const names = Object.keys(entries) as (keyof typeof entries)[];
const shownNames = names.map((name) => `"${name}"`).join(", ");
const modulePath =
  '"module" is "./" and the path of the code below the folder of the package. Its names have only letters from a to z, ' +
  "digits and . _ - + @, and the last one ends in .js, .mjs or .ts.";

function notRead(from: Package, read: OrdinaryRead & { ok: false }): Fault {
  const what =
    read.reason === "unreadable"
      ? `cannot be opened (${read.code})`
      : `is ${read.reason === "too large" ? "larger than 1 MiB" : "no ordinary file"}`;
  return { message: inFile(from, `the file ${what}`), fix: "publish it as an ordinary file of at most 1 MiB." };
}

/** Nothing when the package has no file of promises. Runs none of its code. */
export async function readPromises(from: Package): Promise<PromisesRead | undefined> {
  // A link could lead to a private file of whoever checks the package.
  const read = await readOrdinary(join(from.folder, fileName), { mayBeLink: false });
  if (!read.ok) {
    return read.reason === "absent" ? undefined : refusal(from, [notRead(from, read)]);
  }
  const json = readJson(read.bytes, maximumDepth);
  if (!json.ok) {
    return refusal(from, [unreadable(from, json)]);
  }
  if (!isObject(json.value)) {
    return refusal(from, [{ message: inFile(from, "the file holds no object"), fix: `write one with ${shownNames}.` }]);
  }
  const content = json.value;
  const version = await versionOf(from.folder);
  const faults = [
    ...(version === undefined ? [noVersion(from)] : []),
    ...missing(from, content),
    ...(await checkPlaces({ from, content, version }, json.places, json.repeated)),
  ];
  const isRepeated = json.repeated.some(([name]) => name === "capability");
  const capability =
    !isRepeated && entries.capability.fits(content.capability) ? String(content.capability) : undefined;
  if (faults.length > 0 || version === undefined || capability === undefined) {
    return refusal(from, faults, capability);
  }
  const sinceIn = (outer: string) =>
    json.places.flatMap(([name, inner]) =>
      name === outer && inner !== undefined
        ? [{ name: String(inner), since: String((content[outer] as Content)[inner]) }]
        : [],
    );
  const declared = { operations: sinceIn("operations"), promises: sinceIn("promises") };
  const module = content.module === undefined ? {} : { module: String(content.module) };
  return { ok: true, declared: { package: from.name, version, capability, ...declared, ...module } };
}

const refusal = ({ name }: Package, faults: readonly Fault[], capability?: string): PromisesRead => ({
  ok: false,
  ...(capability === undefined ? {} : { capability }),
  problems: faults.map(({ message, fix, file = fileName }) => ({
    code: "contract.invalid_promises",
    plugins: [name],
    message,
    where: [`${safeText(name)}: ${file}`],
    fix: `tell the author of ${safeText(name)}: ${fix}`,
  })),
});

const inFile = ({ name }: Package, what: string) => `In the promises of ${safeText(name)}, ${what}.`;

function unreadable(
  from: Package,
  { reason, line, column }: { reason: "encoding" | "syntax" | "depth"; line: number; column: number },
): Fault {
  const place = `line ${line}, column ${column}`;
  switch (reason) {
    case "encoding":
      return { message: inFile(from, `${place} is not UTF-8`), fix: "save the file as UTF-8." };
    case "syntax":
      return { message: inFile(from, `${place} is not JSON`), fix: "repair the file there." };
    case "depth": {
      const what = `more than ${maximumDepth} levels lie inside each other, from ${place}`;
      return { message: inFile(from, what), fix: "take levels out." };
    }
  }
}

/** The version in the package's own `package.json` (rule 3). */
async function versionOf(folder: string): Promise<string | undefined> {
  const { version } = await readPackageJson(folder);
  return typeof version === "string" && semver.valid(version) !== null ? version : undefined;
}

/** Empty when it cannot be read or holds no object. */
export async function readPackageJson(folder: string): Promise<Content> {
  const read = await readOrdinary(join(folder, "package.json"), { mayBeLink: true });
  if (!read.ok) {
    return {};
  }
  try {
    // Like Node.js, the decoder passes over a byte order mark.
    const content: unknown = JSON.parse(new TextDecoder().decode(read.bytes));
    return isObject(content) ? content : {};
  } catch {
    return {};
  }
}

const noVersion = ({ name }: Package): Fault => ({
  message: `The package.json of ${safeText(name)} has no version that can be read, so nobody can tell since when a promise holds.`,
  fix: 'write a version there, such as "1.0.0".',
});

/** `promises` and `module` may be absent together (rule 5). */
function missing({ name }: Package, content: Content): Fault[] {
  const hasPromises = Object.hasOwn(content, "promises") || Object.hasOwn(content, "module");
  return names
    .filter((entry) => !Object.hasOwn(content, entry) && (hasPromises || (entry !== "promises" && entry !== "module")))
    .map((entry) => ({
      message: `The promises of ${safeText(name)} have no "${entry}".`,
      fix: `add ${entries[entry].expected}.`,
    }));
}

interface Reading {
  readonly from: Package;
  readonly content: Content;
  readonly version: string | undefined;
}

/** In the order of the file. A name that stands twice is named once, and nothing is checked inside what is wrong. */
async function checkPlaces(reading: Reading, places: readonly JsonPlace[], repeated: readonly JsonPlace[]) {
  const keyOf = (place: JsonPlace) => JSON.stringify(place);
  const twice = new Set(repeated.map(keyOf));
  const wrong = new Set<string>();
  const faults: Fault[] = [];
  for (const place of places) {
    const [outer, inner, deeper] = place;
    if (outer === undefined || deeper !== undefined || wrong.has(keyOf([outer])) || wrong.has(keyOf(place))) {
      continue;
    }
    const fault = twice.has(keyOf(place))
      ? { message: inFile(reading.from, standsTwice(place)), fix: "keep one of them." }
      : await checkPlace(reading, String(outer), inner);
    if (fault !== undefined) {
      wrong.add(keyOf(place));
      faults.push(fault);
    }
  }
  return faults;
}

const standsTwice = ([outer, inner]: JsonPlace) =>
  inner === undefined
    ? `${safeValue(outer)} stands more than once`
    : `${safeValue(inner)} stands more than once in ${safeValue(outer)}`;

function checkPlace(reading: Reading, outer: string, inner: string | number | undefined) {
  return inner === undefined ? checkEntry(reading, outer) : checkSince(reading, outer, String(inner));
}

async function checkEntry({ from, content }: Reading, name: string): Promise<Fault | undefined> {
  if (!Object.hasOwn(entries, name)) {
    const message = inFile(from, `${safeValue(name)} means nothing`);
    return { message, fix: `take it out. The names are ${shownNames}.` };
  }
  const { expected, fits }: Entry = entries[name as keyof typeof entries];
  const value = content[name];
  if (!fits(value)) {
    const fix = name === "module" ? modulePath : `write ${name === "format" ? "1" : expected}.`;
    return { message: inFile(from, `"${name}" is ${safeValue(value)}`), fix };
  }
  return name === "module" ? checkModule(from, String(value)) : undefined;
}

const fileFaults: Readonly<Record<FileFault["reason"] | "unclear", readonly [what: string, fix: string]>> = {
  absent: ["is not there", 'publish it, or correct "module".'],
  outside: ["is a link that leads out of the package", "put the file itself into the package."],
  typescript: ["is TypeScript, which Node.js does not run below node_modules", "publish JavaScript."],
  no_module: ["is no ES module", 'write "type": "module" in the package.json, or end the name of the file in .mjs.'],
  unclear: ["lies below a package.json that cannot be read", "repair that package.json."],
};

async function checkModule(from: Package, module: string): Promise<Fault | undefined> {
  const reason = await checkFile(from.folder, module).then(
    (fault) => fault?.reason,
    () => "unclear" as const,
  );
  if (reason === undefined) {
    return undefined;
  }
  const [what, fix] = fileFaults[reason];
  return { message: inFile(from, `the file ${safeValue(module)} ${what}`), fix, file: safeText(module) };
}

/** The version without what follows a hyphen (rule 13). */
export const baseOf = (version: string) => version.replace(/-.*/, "");

/** One entry of `operations` or `promises` (rules 2 and 4). Nothing else that is right holds entries. */
function checkSince({ from, content, version }: Reading, outer: string, name: string): Fault | undefined {
  if (outer === "promises" && !promiseName.test(name)) {
    const fix =
      "a name starts with a letter from a to z, goes on with these, digits and hyphens, and has at most 40 characters.";
    return { message: inFile(from, `${safeValue(name)} cannot name a promise`), fix };
  }
  const what = `the ${outer === "promises" ? "promise" : "operation"} ${safeValue(name)}`;
  const since = (content[outer] as Content)[name];
  if (typeof since !== "string" || !release.test(since) || semver.valid(since) === null) {
    const message = inFile(from, `${what} has the version ${safeValue(since)}`);
    return { message, fix: 'write the version since which it holds, such as "1.0.0".' };
  }
  if (version !== undefined && semver.gt(since, baseOf(version))) {
    const message = inFile(from, `${what} holds since ${since}, but the package has the version ${safeText(version)}`);
    return { message, fix: `write a version up to ${safeText(baseOf(version))}, or give the package a higher one.` };
  }
  return undefined;
}
