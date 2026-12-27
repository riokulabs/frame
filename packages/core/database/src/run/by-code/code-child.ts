// The closed process in which the code of a migration runs. It may read this one file and the folder of the code, so it imports
// nothing but Node.js. Each line that it gets asks something, and gets one line back.
// It loads two files, whose addresses the run gives it when it starts. Nothing here hands on a way to load anything else.
import { writeSync } from "node:fs";
import { createInterface } from "node:readline";
import type { Json } from "@unpublished/contracts";
import type { ChildAnswer, ChildQuestion, CodePlace, RecordResult } from "./messages.ts";

const [, , codeUrl = "", contractsUrl = ""] = process.argv;

type Values = Readonly<Record<string, unknown>>;
interface Contracts {
  readonly readRecordChange: (value: unknown) => { readonly [name: string]: unknown } | undefined;
  readonly plainAmount: (value: unknown) => unknown;
}
/** The default export is not what it has to be. */
class WrongExport extends Error {}

const refuse = (name: string) => () => {
  throw new TypeError(`${name} is not there in the code of a migration.`);
};
function refuseIn(holder: object, ...all: readonly string[]): void {
  for (const name of all) {
    Object.defineProperty(holder, name, { value: refuse(name), configurable: false, writable: false });
  }
}

/** The permissions of Node.js do not cover signals. This comes before anybody imports "node:process", which copies the names. */
const closeSignals = () => refuseIn(process, "kill", "_kill", "_debugProcess");

/** Two runs of the same migration would give two results. */
function closeClocks(): void {
  const { Date: RealDate, performance, Math: math, crypto, Intl: intl } = globalThis;
  const { Now: time } = Reflect.get(globalThis, "Temporal") as { readonly Now: object };
  refuseIn(RealDate, "now");
  globalThis.Date = new Proxy(RealDate, {
    apply: refuse("Date()"),
    construct: (target, given, made) =>
      given.length === 0 ? refuse("new Date()")() : Reflect.construct(target, given, made),
  });
  RealDate.prototype.constructor = globalThis.Date;
  refuseIn(time, ...Reflect.ownKeys(time).filter((name) => typeof name === "string"));
  refuseIn(Object.getPrototypeOf(performance), "now");
  refuseIn(math, "random");
  refuseIn(Object.getPrototypeOf(crypto), "randomUUID", "getRandomValues");
  const { prototype } = intl.DateTimeFormat;
  const { get } = Object.getOwnPropertyDescriptor(prototype, "format") ?? {};
  const { formatToParts } = prototype;
  const needsValue =
    (work: (...given: never[]) => unknown) =>
    (...given: never[]) =>
      given[0] === undefined ? refuse("the time of now")() : work(...given);
  Object.defineProperty(prototype, "format", {
    get(this: Intl.DateTimeFormat) {
      return needsValue(get?.call(this));
    },
  });
  prototype.formatToParts = function (this: Intl.DateTimeFormat, ...given) {
    return needsValue(formatToParts.bind(this))(...(given as unknown as never[])) as Intl.DateTimeFormatPart[];
  };
}

const wait = new Int32Array(new SharedArrayBuffer(4));
function answer(said: ChildAnswer): void {
  const bytes = Buffer.from(`${JSON.stringify(said)}\n`);
  for (let at = 0; at < bytes.length; ) {
    try {
      at += writeSync(3, bytes, at);
    } catch (error) {
      if ((error as { code?: unknown }).code !== "EAGAIN") {
        throw error;
      }
      Atomics.wait(wait, 0, 0, 5);
    }
  }
}

/** Two numbers alone: the text of an error can hold a value of a record. */
function placeOf(error: unknown): CodePlace | undefined {
  const text = typeof error === "object" && error !== null ? String(Reflect.get(error, "stack")) : "";
  const found = /\/next\.ts\?\d+:(\d{1,7})(?::(\d{1,7}))?/u.exec(text);
  return found === null ? undefined : { line: Number(found[1]), column: Number(found[2] ?? 1) };
}

let loaded = 0;
/** Anew each time, so that a variable in the file keeps nothing. */
async function load({ readRecordChange }: Contracts) {
  loaded += 1;
  const { default: given } = (await import(`${codeUrl}?${loaded}`)) as { readonly default?: unknown };
  const changes = (Array.isArray(given) ? given : [given]).map((one) => readRecordChange(one));
  if (changes.length === 0 || changes.includes(undefined)) {
    throw new WrongExport();
  }
  return changes as readonly { readonly [name: string]: unknown }[];
}

const isTexts = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((one) => typeof one === "string");

async function describe(contracts: Contracts): Promise<ChildAnswer> {
  const changes = (await load(contracts)).map(({ collection, from, to, change }) => {
    if (typeof collection !== "string" || !isTexts(from) || !isTexts(to) || typeof change !== "function") {
      throw new WrongExport();
    }
    return { collection, from: [...from], to: [...to] };
  });
  return { changes };
}

function resultOf(change: (record: Values) => unknown, record: Values, { plainAmount }: Contracts): RecordResult {
  let given: unknown;
  try {
    given = change(record);
  } catch (error) {
    const at = placeOf(error);
    return { left: "threw", ...(at && { at }) };
  }
  if (typeof given !== "object" || given === null || Array.isArray(given)) {
    return { left: "nothing" };
  }
  if (typeof Reflect.get(given, "then") === "function") {
    return { left: "promise" };
  }
  // What is no JSON is lost or changed on the way, and the run checks each value that arrives.
  const values = Object.entries(given).map(([name, value]) => [name, plainAmount(value) as Json] as const);
  return { values: Object.fromEntries(values) };
}

async function work(
  contracts: Contracts,
  { change: index, records, turned }: Extract<ChildQuestion, { records: unknown }>,
): Promise<ChildAnswer> {
  const change = (await load(contracts))[index]?.["change"] as (record: Values) => unknown;
  const order = turned ? records.toReversed() : records;
  const results = order.map((record) => resultOf(change, Object.freeze(record), contracts));
  return { results: turned ? results.toReversed() : results };
}

/** What Node.js says of an import that leads to nothing. */
const notThere = new Set([
  ...["ERR_MODULE_NOT_FOUND", "ERR_ACCESS_DENIED", "ERR_PACKAGE_PATH_NOT_EXPORTED", "ERR_UNSUPPORTED_DIR_IMPORT"],
  ...["ERR_UNSUPPORTED_ESM_URL_SCHEME", "ERR_UNKNOWN_BUILTIN_MODULE", "ERR_INVALID_MODULE_SPECIFIER"],
]);
function refusalOf(error: unknown): ChildAnswer {
  if (error instanceof WrongExport) {
    return { refused: "export" };
  }
  const at = placeOf(error);
  const isSyntax = error instanceof SyntaxError;
  // With a place, the code itself was already running.
  const isImport = isSyntax
    ? error.message.includes("does not provide an export named")
    : at === undefined && notThere.has(String((error as { code?: unknown } | null)?.code));
  return { refused: isImport ? "import" : isSyntax ? "syntax" : "threw", ...(at && { at }) };
}

process.env["TZ"] = "UTC";
const contracts = (await import(contractsUrl)) as Contracts;
closeSignals();
closeClocks();
for await (const line of createInterface({ input: process.stdin })) {
  const asked = JSON.parse(line) as ChildQuestion;
  answer(await ("records" in asked ? work(contracts, asked) : describe(contracts)).catch(refusalOf));
}
