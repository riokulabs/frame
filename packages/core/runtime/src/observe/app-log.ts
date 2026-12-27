// What the code of an app writes to its log. Only what the app itself knows gets in: numbers, IDs, and words from its own
// code and its model. Everything else could be what a customer typed, so it is left out and counted.
import { inspect } from "node:util";
import { isProxy } from "node:util/types";
import { type Log, type ShownError, someText, textOfShown } from "@unpublished/contracts";

export interface AppEntry {
  readonly level: "info" | "warn" | "error";
  readonly text?: string;
  /** In place of a text that is not in the code of the app: where the log was called. */
  readonly at?: string;
  readonly values?: Readonly<Record<string, string | number | boolean | null>>;
  /** The names of the values that can hold any text. */
  readonly shown?: readonly string[];
  readonly leftOut?: number;
  readonly error?: ShownError;
}
/** In development, for whoever sits before the window: what the entry had to leave out. It never gets into an entry. */
export interface OnlyForWindow {
  readonly text?: string;
  readonly values: readonly { readonly name: string; readonly value: string }[];
}
export interface KnownToApp {
  /** Every text and every word in its code. */
  readonly texts: ReadonlySet<string>;
  readonly names: ReadonlySet<string>;
  /** What a value can be: a collection, a field, a state, an option, a role, an action or a job. */
  readonly words: ReadonlySet<string>;
  /** The options and states of fields that say something about a person. None of them can be a text either. */
  readonly personalWords: ReadonlySet<string>;
  /** Whether a field with this name says something about a person. */
  readonly isPersonal: (name: string) => boolean;
  readonly holdsSecret: (text: string) => boolean;
  readonly show: (error: unknown) => ShownError;
}
export interface AppLogOptions {
  readonly known: KnownToApp;
  readonly write: (entry: AppEntry, leftOut?: OnlyForWindow) => void;
  readonly isDevelopment: boolean;
  /** For a plugin. What it wants to show counts for nothing, because nobody who runs the app has read its code. */
  readonly mayShow: boolean;
}

const mostValues = 20;
const longestText = 200;
const nameForm = /^[a-z][A-Za-z0-9]{0,39}$/u;
const idForm = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
/** The number of a card has 14 digits or more, and a moment in milliseconds has 13. */
const tooLarge = 1e13;

/** Without half a character at its end. */
const cut = (text: string) => text.slice(0, longestText).replace(/[\uD800-\uDBFF]$/u, "");

export function makeAppLog({ known, write, mayShow, isDevelopment }: AppLogOptions): Log {
  const writeAt = (level: AppEntry["level"]) => (text: unknown, values?: unknown) => {
    try {
      const entry = { level, ...textIn(known, text), ...valuesIn(known, values, mayShow) };
      write(entry, isDevelopment ? leftOutOf(known, entry, text, values) : undefined);
    } catch {
      // Whatever the code gives, a line of the log is no reason to fail.
    }
  };
  return Object.freeze({ info: writeAt("info"), warn: writeAt("warn"), error: writeAt("error") }) as Log;
}

function textIn({ texts, personalWords, holdsSecret, show }: KnownToApp, text: unknown): Pick<AppEntry, "text" | "at"> {
  if (typeof text === "string" && texts.has(text) && !personalWords.has(text) && !holdsSecret(text)) {
    return { text: cut(text) };
  }
  const { at } = show(new Error("Only for its place."));
  return { at: at === "not known" ? at : (at[0] ?? "not known") };
}

type Plain = string | number | boolean | null;
type Kept = { readonly value: Plain; readonly isShown?: true } | { readonly error: ShownError } | undefined;

/** Runs none of the code in `given`. */
function valuesIn(known: KnownToApp, given: unknown, mayShow: boolean): Omit<AppEntry, "level" | "text" | "at"> {
  if (given === undefined) {
    return {};
  }
  if (typeof given !== "object" || given === null || isProxy(given)) {
    return { leftOut: 1 };
  }
  const all = Object.entries(Object.getOwnPropertyDescriptors(given)).filter(
    ([, property]) => !("value" in property) || property.value !== undefined,
  );
  const kept = all
    .slice(0, mostValues)
    .map(([name, property]) => ({ name, one: keep(known, name, property, mayShow) }));
  const values = kept.flatMap(({ name, one }) => (one && "value" in one ? [[name, one.value] as const] : []));
  const shown = kept.flatMap(({ name, one }) => (one && "isShown" in one ? [name] : []));
  const [error] = kept.flatMap(({ one }) => (one && "error" in one ? [one.error] : []));
  const leftOut = all.length - values.length - (error === undefined ? 0 : 1);
  return {
    ...(values.length > 0 && { values: Object.fromEntries(values) }),
    ...(shown.length > 0 && { shown }),
    ...(leftOut > 0 && { leftOut }),
    ...(error !== undefined && { error }),
  };
}

/** Nothing for what is left out. A getter has no value, and does not run. */
function keep(known: KnownToApp, name: string, property: PropertyDescriptor, mayShow: boolean): Kept {
  const text = textOfShown(property.value);
  const isName = nameForm.test(name) && known.names.has(name);
  if (text !== undefined) {
    const fits = typeof text === "string" && mayShow && isName && !known.holdsSecret(text);
    return fits ? { value: cut(text), isShown: true } : undefined;
  }
  if (name === "error" && "value" in property) {
    return { error: known.show(property.value) };
  }
  const value = isName && !known.isPersonal(name) ? plainValue(known, property.value) : undefined;
  return value === undefined ? undefined : { value };
}

/** Nothing for what could be from outside. */
function plainValue({ words, holdsSecret }: KnownToApp, value: unknown): Plain | undefined {
  switch (typeof value) {
    case "boolean":
      return value;
    case "bigint":
    case "number": {
      const number = Number(value);
      return Math.abs(number) < tooLarge && !holdsSecret(String(value)) ? number : undefined; // `NaN` is not smaller either.
    }
    case "string":
      return (idForm.test(value) || words.has(value)) && !holdsSecret(value) ? value : undefined;
    default:
      return value === null ? null : undefined;
  }
}

function leftOutOf({ holdsSecret }: KnownToApp, entry: AppEntry, text: unknown, given: unknown): OnlyForWindow {
  const shownIn = (value: unknown): string => {
    const hasSecret =
      isProxy(value) ||
      (typeof value === "string" ? holdsSecret(value) : someText(value, holdsSecret, { runs: false }));
    return hasSecret
      ? "[not shown]"
      : inspect(textOfShown(value) ?? value, {
          ...{ depth: 1, customInspect: false, breakLength: Number.POSITIVE_INFINITY },
          ...{ maxStringLength: longestText, maxArrayLength: 5 },
        });
  };
  const isObject = typeof given === "object" && given !== null && !isProxy(given);
  const all = isObject ? Object.entries(Object.getOwnPropertyDescriptors(given)) : [];
  const missing = all.filter(
    ([name, { value }]) =>
      value !== undefined &&
      !Object.hasOwn(entry.values ?? {}, name) &&
      !(name === "error" && entry.error !== undefined),
  );
  return {
    ...(entry.text === undefined && { text: shownIn(text) }),
    values: missing.slice(0, mostValues).map(([name, { value }]) => ({
      name: holdsSecret(name) ? "[not shown]" : cut(name),
      value: shownIn(value),
    })),
  };
}
