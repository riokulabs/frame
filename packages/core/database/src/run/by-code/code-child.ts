// The closed process in which the code of a migration runs. It may read this one file and the files of `contracts`, so it
// imports nothing but Node.js. The code comes over the pipe. Each line that it gets asks something, and gets one line back.
import { readFileSync, writeSync } from "node:fs";
import { registerHooks } from "node:module";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { Json } from "@unpublished/contracts";
import type { ChildAnswer, ChildQuestion, CodePlace, RecordResult } from "./messages.ts";

type Values = Readonly<Record<string, unknown>>;
interface Contracts {
  readonly readRecordChange: (value: unknown) => { readonly [name: string]: unknown } | undefined;
  readonly plainAmount: (value: unknown) => unknown;
}
interface Start {
  readonly code: string;
  /** The names under which an app imports the framework. */
  readonly names: readonly string[];
  readonly entry: string;
  readonly files: readonly string[];
}

const scheme = "migration-code:";
/** What the code of a migration may import, as its text says. Anything else is not there. */
const forCode = "migration-framework:";

class Refusal extends Error {
  readonly why: "import" | "export";
  constructor(why: "import" | "export") {
    super(why);
    this.why = why;
  }
}

function openTo({ code, names, entry, files }: Start): void {
  const allowed = new Set(files);
  registerHooks({
    resolve(specifier, { parentURL = "" }) {
      const isOfCode = parentURL.startsWith(scheme);
      if (isOfCode && names.includes(specifier)) {
        return { url: forCode, shortCircuit: true };
      }
      const url = !isOfCode && specifier.startsWith(".") ? new URL(specifier, parentURL).href : specifier;
      if (isOfCode || !(allowed.has(url) || url.startsWith(scheme))) {
        throw new Refusal("import");
      }
      return { url, shortCircuit: true };
    },
    load(url) {
      if (url === forCode) {
        const source = `export { changeRecords, Decimal, Money } from ${JSON.stringify(entry)};`;
        return { format: "module", source, shortCircuit: true };
      }
      return url.startsWith(scheme)
        ? { format: "module-typescript", source: code, shortCircuit: true }
        : { format: "module", source: readFileSync(fileURLToPath(url), "utf8"), shortCircuit: true };
    },
  });
}

/** Two runs of the same migration would give two results. */
function closeClocks(): void {
  const refuse = (name: string) => () => {
    throw new TypeError(`${name} is not there in the code of a migration.`);
  };
  const { Date: RealDate, performance, Math: math, crypto, Intl: intl } = globalThis;
  const { Now: time } = Reflect.get(globalThis, "Temporal") as { readonly Now: object };
  const refuseIn = (holder: object, ...all: readonly string[]) => {
    for (const name of all) {
      Object.defineProperty(holder, name, { value: refuse(name), configurable: false, writable: false });
    }
  };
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
  const found = /migration-code:\?\d+:(\d{1,7})(?::(\d{1,7}))?/u.exec(text);
  return found === null ? undefined : { line: Number(found[1]), column: Number(found[2] ?? 1) };
}

let loaded = 0;
/** Anew each time, so that a variable in the file keeps nothing. */
async function load({ readRecordChange }: Contracts) {
  loaded += 1;
  const { default: given } = (await import(`${scheme}?${loaded}`)) as { readonly default?: unknown };
  const changes = (Array.isArray(given) ? given : [given]).map((one) => readRecordChange(one));
  if (changes.length === 0 || changes.includes(undefined)) {
    throw new Refusal("export");
  }
  return changes as readonly { readonly [name: string]: unknown }[];
}

const isTexts = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((one) => typeof one === "string");

async function describe(contracts: Contracts): Promise<ChildAnswer> {
  const changes = (await load(contracts)).map(({ collection, from, to, change }) => {
    if (typeof collection !== "string" || !isTexts(from) || !isTexts(to) || typeof change !== "function") {
      throw new Refusal("export");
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

function refusalOf(error: unknown): ChildAnswer {
  const at = placeOf(error);
  const isSyntax = error instanceof SyntaxError;
  return { refused: error instanceof Refusal ? error.why : isSyntax ? "syntax" : "threw", ...(at && { at }) };
}

process.env["TZ"] = "UTC";
let contracts: Contracts | undefined;
for await (const line of createInterface({ input: process.stdin })) {
  const asked = JSON.parse(line) as ChildQuestion | { readonly start: Start };
  if ("start" in asked) {
    openTo(asked.start);
    contracts = (await import(asked.start.entry)) as Contracts;
    closeClocks();
  } else if (contracts !== undefined) {
    const known = contracts;
    answer(await ("records" in asked ? work(known, asked) : describe(known)).catch(refusalOf));
  }
}
