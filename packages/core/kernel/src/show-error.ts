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
export function calledAt(ours: (...inputs: never[]) => unknown, name: string, error: PluginError): PluginError {
  Error.captureStackTrace(error, ours);
  ownErrors.set(error, { name, fix: error.fix });
  return error;
}

/** The end of a fix that tells an author to add a name to a list. */
export const standingThere = (names: readonly string[]): string =>
  names.length === 0 ? "Nothing stands there now." : `These stand there now: ${names.map(quoted).join(", ")}.`;

const mostCauses = 3;
// A line of an old message can stand among the places. The pattern below would search a very long one for seconds.
const longestLine = 5000;
const secretText = "The text of the error is left out, because it contains a secret.";
export const secretPlace = "The place is left out, because it contains a secret.";
export const unknownPlace = "The place is not known.";
const shown = ["message", "stack", "cause"];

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
  const start = typeof message === "string" ? stack.indexOf(message) : -1;
  if (start !== -1) {
    return stack.slice(start + message.length).split("\n");
  }
  // The message was changed after the stack was written, so only the end of the stack is sure.
  const lines = stack.split("\n");
  return lines.slice(lines.findLastIndex((line) => !line.startsWith("    at ")) + 1);
}

/** For a file that Node.js could not read as code, it writes the file and the line above the error. */
function fileAbove({ stack }: Error): string | undefined {
  const [first = ""] = typeof stack === "string" ? stack.split("\n", 1) : [];
  return first.length <= longestLine && /^file:.+:\d+$/.test(first) ? first : undefined;
}

/** The first place outside Node.js, as the stack has it. */
export const placeOf = (error: Error): string | undefined =>
  attempt(
    () =>
      framesOf(error)
        .filter((line) => line.length <= longestLine)
        .map((line) => /^ {4}at (?:.*? \((.+:\d+:\d+)\)|(?:async )?([^(].*:\d+:\d+))$/.exec(line))
        .map((found) => found?.[1] ?? found?.[2])
        .find((found) => found !== undefined && !found.startsWith("node:")) ?? fileAbove(error),
    undefined,
  );

const holdsMore = (error: Error): boolean =>
  attempt(
    () =>
      Reflect.ownKeys(error).some((key) => !shown.includes(String(key))) ||
      (error.cause !== undefined && !isNativeError(error.cause)),
    true,
  );

/** What was thrown, if it is an error, and its causes. `next` is what comes below those that are shown. */
export function errorsOf(thrown: unknown): { errors: Error[]; next: unknown } {
  const errors: Error[] = [];
  let next = thrown;
  while (isNativeError(next) && errors.length <= mostCauses) {
    const current = next;
    errors.push(current);
    next = attempt(() => current.cause, undefined);
  }
  return { errors, next };
}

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
  const { errors, next } = errorsOf(thrown);
  // A name in a text of ours is cut and in its safe form already, so the secret is looked for in the name itself.
  const isSecret = (error: Error) => holdsSecret(textOf(error)) || holdsSecret(ownErrors.get(error)?.name ?? "");
  const show = (error: unknown) => {
    const text = textOf(error); // Before anything in it is cut or replaced (rule 44).
    return holdsSecret(text) || (isNativeError(error) && isSecret(error)) ? secretText : says + safeText(text);
  };
  const [first = thrown, ...causes] = errors;
  const lines = [show(first), ...causes.map((cause) => `The cause: ${show(cause)}`)];
  if (isNativeError(next) || errors.some(holdsMore)) {
    lines.push("This error holds more, which is left out here.");
  }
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
