// What a report shows of an error that a plugin threw: its texts and places, and no other value (RFC 11 rules 26 to 30).
import { isNativeError } from "node:util/types";
import { safeText } from "@unpublished/contracts";

export interface ShownError {
  /** One line for the error and one for each of its causes. */
  text: string;
  places: string[];
}

const mostCauses = 3;
// A line of an old message can stand among the places. The pattern below would search a very long one for seconds.
const longestLine = 5000;
const shown = ["message", "stack", "cause"];

/** Reading an error can run code of the plugin. */
function attempt<T>(read: () => T, otherwise: T): T {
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

/** The first place outside Node.js. Each part of its path for itself, because the safe form of a long text loses its end. */
function placeOf(error: Error): string | undefined {
  const place = framesOf(error)
    .filter((line) => line.length <= longestLine)
    .map((line) => /^ {4}at (?:.*? \((.+:\d+:\d+)\)|(?:async )?([^(].*:\d+:\d+))$/.exec(line))
    .map((found) => found?.[1] ?? found?.[2])
    .find((found) => found !== undefined && !found.startsWith("node:"));
  return place
    ?.split("/")
    .map((part) => (part === "" ? "" : safeText(part)))
    .join("/");
}

const holdsMore = (error: Error): boolean =>
  attempt(
    () =>
      Reflect.ownKeys(error).some((key) => !shown.includes(String(key))) ||
      (error.cause !== undefined && !isNativeError(error.cause)),
    true,
  );

/** `plugin` is the name of its package, if it is known who threw it. */
export function showError(plugin: string | undefined, thrown: unknown): ShownError {
  const says = `${plugin === undefined ? "the error" : safeText(plugin)} says: `;
  const lines = [`${says}${safeText(textOf(thrown))}`];
  const places: string[] = [];
  let isLeftOut = false;
  let error = thrown;
  for (let causes = 0; isNativeError(error); causes += 1) {
    const current = error;
    if (causes > mostCauses) {
      isLeftOut = true;
      break;
    }
    if (causes > 0) {
      lines.push(`The cause: ${says}${safeText(textOf(current))}`);
    }
    const place = attempt(() => placeOf(current), undefined);
    places.push(...(place === undefined ? [] : [place]));
    isLeftOut ||= holdsMore(current);
    error = attempt(() => current.cause, undefined);
  }
  if (isLeftOut) {
    lines.push("This error holds more, which is left out here.");
  }
  return { text: lines.join("\n"), places };
}
