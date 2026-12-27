// What a report shows of an error that a plugin threw: its texts and places, and no other value (RFC 11 rules 26 to 30 and 44).
import { isNativeError } from "node:util/types";
import { type PluginError, safeText } from "@unpublished/contracts";
import { quoted, shownPath } from "./shown.ts";

type HoldsSecret = (text: string) => boolean;

export interface ShownError {
  /** One line for the error and one for each of its causes. */
  text: string;
  places: string[];
  /** What the framework itself says about it, if the error is one of its own. */
  fix?: string;
}

/** Of each error that `calledAt` gave: a plugin can change the error, but not this. */
const ownErrors = new WeakMap<Error, { name: string; fix: string }>();

/**
 * For an error of ours that a plugin gets when it calls `ours` with `name`. Its stack begins at the line that called, so
 * a report names that one and not ours.
 */
export function calledAt(ours: (...inputs: never[]) => unknown, name: unknown, error: PluginError): PluginError {
  Error.captureStackTrace(error, ours);
  ownErrors.set(error, { name: typeof name === "string" ? name : "", fix: error.fix });
  return error;
}

/** A plugin in JavaScript can give anything as a name. Only its type is shown: a secret deep inside would not be found. */
export const noText = (does: string, name: unknown, names: readonly string[]) => ({
  message: `${does}, but gives a value of the type ${typeof name} as its name.`,
  fix: `give the name as a text. ${standingThere(names)}`,
});

/** The end of a fix that tells an author to add a name to a list. */
export const standingThere = (names: readonly string[]): string =>
  names.length === 0 ? "Nothing stands there now." : `These stand there now: ${names.map(quoted).join(", ")}.`;

const mostCauses = 3;
// A line of an old message can stand among the places. The pattern below would search a very long one for seconds.
const longestLine = 5000;
/** Code can make a stack as long as it likes. */
const mostOfStack = 100_000;
/** Enough of a message to find where it begins in the stack. */
const startOfMessage = 1000;
/** So many places Node.js writes, unless `Error.stackTraceLimit` says more. */
const usualPlaces = 10;
const secretText = "The text of the error is left out, because it contains a secret.";
export const secretPlace = "The place is left out, because it contains a secret.";
export const unknownPlace = "The place is not known.";

/** Reading an error can run code of the plugin. */
export function attempt<T>(read: () => T, otherwise: T): T {
  try {
    return read();
  } catch {
    return otherwise;
  }
}

const textOf = (error: unknown): string =>
  attempt(() => String(isNativeError(error) ? error.message : error), "an error that cannot be shown");

/** The lines of the stack that name places. A message can have lines that only look like it. */
function framesOf({ stack, message }: Error): string[] {
  if (typeof stack !== "string") {
    return [];
  }
  const start =
    typeof message === "string" ? stack.slice(0, mostOfStack).indexOf(message.slice(0, startOfMessage)) : -1;
  if (start !== -1 && stack.startsWith(message, start)) {
    const end = start + message.length;
    return stack.slice(end, end + mostOfStack).split("\n");
  }
  // The message was changed after the stack was written, so only the end of the stack is sure. Lines of the old message
  // can look like places too. With no more lines than Node.js writes, they cannot push out a real one.
  const lines = stack.slice(-mostOfStack).split("\n");
  const places = lines.slice(lines.findLastIndex((line) => !line.startsWith("    at ")) + 1);
  return places.slice(-Math.max(usualPlaces, Number(Error.stackTraceLimit) || 0));
}

/** For a file that Node.js could not read as code, it writes the file and the line above the error. */
function fileAbove({ stack }: Error): string | undefined {
  const [first = ""] = typeof stack === "string" ? stack.split("\n", 1) : [];
  return first.length <= longestLine && /^file:.+:\d+$/.test(first) ? first : undefined;
}

/** The first places outside Node.js, as the stack has them. */
export const placesOf = (error: Error, most: number): string[] =>
  attempt(() => {
    const places = framesOf(error)
      .filter((line) => line.length <= longestLine)
      .map((line) => /^ {4}at (?:.*? \((.+:\d+:\d+)\)|(?:async )?([^(].*:\d+:\d+))$/.exec(line))
      .flatMap((found) => found?.[1] ?? found?.[2] ?? [])
      .filter((found) => !found.startsWith("node:"));
    const above = places.length === 0 ? fileAbove(error) : undefined;
    return above === undefined ? places.slice(0, most) : [above];
  }, []);

export const placeOf = (error: Error): string | undefined => placesOf(error, 1)[0];

/** What was thrown, if it is an error, and its causes. */
export function errorsOf(thrown: unknown): Error[] {
  const errors: Error[] = [];
  let next = thrown;
  while (isNativeError(next) && errors.length <= mostCauses) {
    const current = next;
    errors.push(current);
    next = attempt(() => current.cause, undefined);
  }
  return errors;
}

/**
 * What an error and its causes say, for the developer alone. One that contains a secret is left out before anything in it is
 * cut or replaced, also if a line break or another space stands inside it. Nothing for a thrown value that is no error: it has no message.
 */
export const messagesOf = (thrown: unknown, holdsSecret: HoldsSecret): readonly string[] =>
  errorsOf(thrown).map((error) => {
    const text = textOf(error);
    // A line break can stand inside a secret, or in the place of a space that belongs to it.
    const isSecret = ["", " "].some((space) => holdsSecret(text.replace(/\s+/gu, space)));
    return isSecret || holdsSecret(text) ? secretText : safeText(text);
  });

/** An address can hold a secret in its encoded form too. A path has none, and may have a % in it. */
function showPlace(place: string, holdsSecret: HoldsSecret): string {
  const isAddress = /^[a-z][a-z\d+.-]*:/i.test(place);
  const decoded = isAddress ? attempt(() => decodeURIComponent(place), undefined) : place;
  if (decoded === undefined) {
    return "The place is left out, because it cannot be decoded.";
  }
  return holdsSecret(place) || holdsSecret(decoded) ? secretPlace : shownPath(place);
}

/** For an app that has not run. `plugin` is the name of its package, if it is known who threw it. */
export function showError(plugin: string | undefined, thrown: unknown, holdsSecret: HoldsSecret): ShownError {
  const says = `${plugin === undefined ? "the error" : safeText(plugin)} says: `;
  const errors = errorsOf(thrown);
  // A name in a text of ours is cut and in its safe form already, so the secret is looked for in the name itself.
  const isSecret = (error: Error) => holdsSecret(textOf(error)) || holdsSecret(ownErrors.get(error)?.name ?? "");
  const show = (error: unknown) => {
    const text = textOf(error); // Before anything in it is cut or replaced (rule 44).
    return holdsSecret(text) || (isNativeError(error) && isSecret(error)) ? secretText : says + safeText(text);
  };
  const [first = thrown, ...causes] = errors;
  const lines = [show(first), ...causes.map((cause) => `The cause: ${show(cause)}`)];
  const places = errors.flatMap((error) => {
    const place = placeOf(error);
    if (place !== undefined) {
      return [showPlace(place, holdsSecret)];
    }
    return ownErrors.has(error) ? [unknownPlace] : [];
  });
  const own = errors.find((error) => ownErrors.has(error) && !isSecret(error));
  const fix = own && ownErrors.get(own)?.fix;
  return { text: lines.join("\n"), places, ...(fix === undefined ? {} : { fix }) };
}
