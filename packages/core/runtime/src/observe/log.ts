// The log of a running app: one line of JSON for each entry (RFC 30 rules 5 to 7 and 20 to 23). In development the same
// lines go to the window (RFC 54 rules 2 and 8).
import { isProxy } from "node:util/types";
import type { ShownError } from "@unpublished/contracts";

export type { ShownError };

import type { AppEntry } from "./app-log.ts";
import { type EventName, events, type LogEvent, type ToldEvent, type WindowValues, windowEvents } from "./events.ts";

/** What the entry is about. A part that does not have its form, or that names nothing we know, is left out. */
export interface About {
  /** Of several processes, the one that it is about. Absent: the one that writes it. */
  readonly process?: number;
  readonly request?: string;
  readonly run?: string;
  /** An ID that the app has looked up. */
  readonly workspace?: string;
  /** The kind and the ID, such as `member:0192…`. */
  readonly caller?: string;
  readonly action?: string;
  /** The ID of a hook of this action. */
  readonly hook?: string;
  /** By the name of the action, how many requests began it. */
  readonly actions?: Readonly<Record<string, number>>;
  readonly job?: string;
  /** A field in the input of this job, such as the one that names a record which is hidden from whoever asked. */
  readonly field?: string;
  readonly plugin?: string;
  /** The method and the address, as the author of the route wrote them. */
  readonly route?: string;
  /** A role of the app. */
  readonly role?: string;
  readonly error?: ShownError;
  readonly values?: unknown;
}

/** What the log uses of a stream. */
export interface Output {
  readonly writableLength: number;
  write(text: string, done: (error?: Error | null) => void): unknown;
  on(event: "error", hear: () => void): unknown;
}

export interface LogOptions {
  readonly release: string;
  /** Which process writes it, if one start runs several. */
  readonly process?: number | undefined;
  /** Every name that may stand in an entry. */
  readonly names: Readonly<Record<"action" | "job" | "plugin", ReadonlySet<string>>> & {
    readonly route?: ReadonlySet<string>;
    readonly hook?: ReadonlySet<string>;
    readonly role?: ReadonlySet<string>;
    readonly field?: ReadonlySet<string>;
    /** For values that are a `name`. */
    readonly name?: ReadonlySet<string>;
    /** For values that are a `text_in_code`. */
    readonly text?: Pick<ReadonlySet<string>, "has">;
  };
  /** For tests. Without it, standard output. */
  readonly output?: Output;
  /** For tests, in milliseconds. */
  readonly now?: () => number;
}

export interface Log {
  /** Never throws, and nobody waits for it. `ofApp`: what the code of the app said about it. It was checked. */
  add(event: EventName, about?: About, ofApp?: AppEntry): void;
  /** For an event that is stated elsewhere. `name` is a whole name, and was checked. */
  addStated(name: string, event: LogEvent, about?: About): void;
  /** For what the code of the app or of a plugin writes. It was checked. */
  addOfApp(entry: AppEntry, about: Omit<About, "values" | "error">): void;
  /** `dropped` counts the entries that no `log.missing` has told of yet. */
  state(): { readonly isClosed: boolean; readonly dropped: number };
  /** How many entries did not arrive since the start. */
  lost(): number;
  /** Waits until everything is written, but 1 second at most. Then the process may end. */
  end(): Promise<void>;
}

/** The events of an app in development, for its window. */
export interface WindowLog extends Log {
  /** For what no log may have. */
  tell<Name extends keyof WindowValues>(
    event: Name,
    values: Partial<WindowValues[Name]>,
    about?: Omit<About, "values">,
  ): void;
}

const mostWaiting = 8_000_000; // Bytes.
const fewWaiting = 4_000_000;
const mostEndMs = 1_000;

export function makeLog(options: LogOptions): Log {
  const { tell: _, ...log } = makeBoth(options);
  return Object.freeze<Log>(log);
}

/** `output` is the pipe that the window reads. */
export const makeWindowLog = (options: LogOptions & { readonly output: Output }): WindowLog =>
  Object.freeze<WindowLog>(makeBoth(options));

function makeBoth({ output = process.stdout, now = Date.now, ...about }: LogOptions): WindowLog {
  const lineOf = lineMaker({ ...about, now });
  const { write, state, lost, end } = writer(output, now, (dropped, seconds) =>
    lineOf("log.missing", events["log.missing"], { values: { dropped, seconds } }),
  );
  const addStated = (name: string, event: ToldEvent, about: About = {}, ofApp?: AppEntry) => {
    if (!state().isClosed) {
      write(lineOf(name, event, about, ofApp));
    }
  };
  return {
    add: (event, about, ofApp) =>
      Object.hasOwn(events, event)
        ? addStated(event, events[event], about, ofApp)
        : addStated("log.unknown_event", events["log.unknown_event"], about),
    addStated,
    addOfApp: (entry, about) => addStated("app.log", { level: entry.level }, about, entry),
    tell: (event, values, about) => addStated(event, windowEvents[event], { ...about, values }),
    state,
    lost,
    end,
  };
}

function lineMaker({
  release,
  names,
  now,
  process: number,
}: Omit<LogOptions, "output" | "now"> & { readonly now: () => number }) {
  return (name: string, { level, values: types }: ToldEvent, about: About, ofApp?: AppEntry): string => {
    const { values, shown: shownNames, leftOut } = allValues(checked(names, types, about.values), ofApp);
    const entry = {
      time: new Date(now()).toISOString(),
      ...{ level, event: name, release, process: about.process ?? number },
      request: fitting(about.request, requestNumber),
      run: fitting(about.run, requestNumber),
      workspace: fitting(about.workspace, uuid),
      caller: fitting(about.caller, caller),
      action: known(about.action, names.action),
      hook: known(about.hook, names.hook ?? new Set()),
      actions: knownCounts(about.actions, names.action),
      job: known(about.job, names.job),
      field: known(about.field, names.field ?? new Set()),
      plugin: known(about.plugin, names.plugin),
      route: known(about.route, names.route ?? new Set()),
      role: known(about.role, names.role ?? new Set()),
      error: about.error ?? ofApp?.error,
      text: ofApp?.text,
      at: ofApp?.at,
      values: Object.keys(values).length === 0 ? undefined : values,
      shown: shownNames,
      leftOut: leftOut === 0 ? undefined : leftOut,
    };
    // Shown as in RFC 8 rule 39, so a terminal cannot be made to show something else.
    const shown = (unit: string) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`;
    return `${JSON.stringify(entry).replace(/[^ -~]/g, shown)}\n`;
  };
}

/** Writes lines, and counts those that do not arrive. */
export function writer(output: Output, now: () => number, missing: (dropped: number, seconds: number) => string) {
  let isClosed = false;
  let dropped = 0;
  let allLost = 0;
  let droppedSince = 0;
  let open = 0;
  /** Several apps in a process can wait for the same output. */
  const waiting = new Set<() => void>();
  /** After an error, a part of a line may stand there without its end. */
  let hasBrokenLine = false;

  /** `count` and `since` are what is missing when this line does not arrive. */
  function write(line: string, count = 1, since = now(), isReport = false): void {
    const drop = () => {
      droppedSince = dropped === 0 ? since : Math.min(droppedSince, since);
      dropped += count;
      allLost += isReport ? 0 : count; // What a report tells of was lost before.
    };
    const text = hasBrokenLine ? `\n${line}` : line;
    if (output.writableLength + text.length > mostWaiting) {
      drop();
      return;
    }
    open += 1;
    hasBrokenLine = false;
    output.write(text, (error) => {
      open -= 1;
      if (error) {
        isClosed ||= isEnd(error);
        hasBrokenLine = true;
        drop();
      } else if (dropped > 0 && output.writableLength < fewWaiting) {
        tellMissing(); // Never right after an error: it would fail as well, and so on without an end.
      }
      if (open === 0) {
        for (const goOn of waiting) {
          goOn();
        }
      }
    });
  }

  function tellMissing(): void {
    const [count, since] = [dropped, droppedSince];
    dropped = 0;
    write(missing(count, Math.max(0, now() - since) / 1_000), count, since, true);
  }

  async function end(): Promise<void> {
    if (open > 0) {
      const done = Promise.withResolvers<void>();
      const timer = setTimeout(done.resolve, mostEndMs);
      waiting.add(done.resolve);
      await done.promise;
      waiting.delete(done.resolve);
      clearTimeout(timer);
    }
  }

  output.on("error", () => {}); // Each write hears of its own error. Without this, the first one would end the app.
  return {
    write: (line: string) => write(line),
    state: () => ({ isClosed, dropped }),
    lost: () => allLost,
    end,
  };
}

/** Nobody reads it any more, and nobody will. */
const isEnd = (error: Error): boolean => "code" in error && ["EPIPE", "ECONNRESET"].includes(String(error.code));

const requestNumber = /^[0-9a-f]{32}$/;
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const caller = /^(member|agent|token|service|user):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$|^(?:system|nobody)$/;

const version = /^[A-Za-z0-9.+-]{1,64}$/;
const serverCode = /^[A-Z0-9_]{1,64}$/;
type TypeOfValue = NonNullable<ToldEvent["values"]>[string];

const fitting = (text: string | undefined, form: RegExp) =>
  typeof text === "string" && form.test(text) ? text : undefined;
const known = (name: string | undefined, all: ReadonlySet<string>) =>
  name !== undefined && all.has(name) ? name : undefined;

/** Nothing if no name of it is known. */
function knownCounts(given: Readonly<Record<string, number>> = {}, all: ReadonlySet<string>) {
  const counts = Object.entries(given).filter(([name, count]) => all.has(name) && Number.isSafeInteger(count));
  return counts.length === 0 ? undefined : Object.fromEntries(counts);
}

/** Those of the framework stay. One of the app that has the same name is counted as left out. */
function allValues(own: ReturnType<typeof checked>, ofApp: AppEntry | undefined) {
  const isFree = (name: string) => !Object.hasOwn(own.values, name);
  const given = Object.entries(ofApp?.values ?? {});
  const free = given.filter(([name]) => isFree(name));
  const shown = (ofApp?.shown ?? []).filter(isFree);
  return {
    values: { ...own.values, ...Object.fromEntries(free) },
    shown: shown.length === 0 ? undefined : shown,
    leftOut: own.leftOut + (ofApp?.leftOut ?? 0) + given.length - free.length,
  };
}

/** Takes only what is stated and fits its type, and counts the rest. None of the code in `given` runs. */
function checked(names: LogOptions["names"], types: ToldEvent["values"] = {}, given: unknown = {}) {
  if (typeof given !== "object" || given === null || isProxy(given)) {
    return { values: {}, leftOut: 1 };
  }
  const properties = Object.entries(Object.getOwnPropertyDescriptors(given));
  const isAbsent = (property: PropertyDescriptor) => "value" in property && property.value === undefined;
  const fits = properties.filter(
    ([name, { value }]) => Object.hasOwn(types, name) && value !== undefined && fitsType(value, types[name], names),
  );
  return {
    values: Object.fromEntries(fits.map(([name, { value }]) => [name, value])),
    leftOut: properties.filter(([, property]) => !isAbsent(property)).length - fits.length,
  };
}

function fitsType(value: unknown, type: TypeOfValue | undefined, { name, text }: LogOptions["names"]): boolean {
  switch (type) {
    case "integer":
      return Number.isSafeInteger(value);
    case "number":
      return Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "id":
      return typeof value === "string" && uuid.test(value);
    case "version":
      return typeof value === "string" && version.test(value);
    case "server_code":
      return typeof value === "string" && serverCode.test(value);
    case "name":
      return typeof value === "string" && name?.has(value) === true;
    case "text_in_code":
      return typeof value === "string" && text?.has(value) === true;
    case "text":
      return typeof value === "string";
    case "texts":
      return Array.isArray(value) && value.every((one) => typeof one === "string");
    default:
      return typeof value === "string" && type !== undefined && type.includes(value);
  }
}
