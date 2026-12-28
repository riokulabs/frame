// An error as it stands in the log: its code and its places, and nothing that it says (RFC 30 rules 11 and 12).
import { sep } from "node:path";
import type { LoadedApp } from "@unpublished/contracts";
import { isWrongQuestion } from "@unpublished/data";
import { errorsOf, type FoundPlace, isOwnCode, messagesOf, placeFinder, placesOf } from "@unpublished/kernel";
import type { Model } from "@unpublished/schema";
import { callsThatFailed, noteCallsOutside, whyUnreached } from "./calls-outside.ts";
import { isDatabaseCode } from "./failed-codes.ts";
import type { ShownError } from "./log.ts";
import { noteSaid } from "./said-by-errors.ts";

const mostPlaces = 10;
/** The words that a question to the records has, besides the names in the model. */
const wordsOfQuestions: ReadonlySet<string> = new Set([
  ...["from", "where", "select", "include", "sort", "limit", "after", "offset", "count", "strong"],
  ...["and", "or", "not", "some", "every", "none", "relation", "field", "op", "value"],
  ...["add", "remove", "amount", "currency", "days", "weeks", "months", "years", "zone"],
]);
/** Behind these, and nowhere else, a number is a position. */
const lists: ReadonlySet<string> = new Set(["and", "or", "value", "sort", "select"]);

/** The list of a relation from the other side, such as `include["ticket.customer"]`: its parts count like all others. */
const inQuotes = /\["([\w.]+)"\]/g;

/** Only its own property, and without running a getter: code of a plugin can put anything there. */
function codeOf(error: Error): string | undefined {
  const code: unknown = Object.getOwnPropertyDescriptor(error, "code")?.value;
  return isOwnCode(code) || isDatabaseCode(code) ? code : undefined;
}

/**
 * Code can pass on keys that a caller has sent, and code of a plugin can change the error. So only what has nothing but words
 * of ours, names in the model and positions is shown. Of any other, a part alone would name a wrong place.
 */
function fieldsOf(error: Error, names: ReadonlySet<string>): Pick<ShownError, "fields" | "leftOut"> {
  const fields: unknown = isWrongQuestion(error) && Object.getOwnPropertyDescriptor(error, "fields")?.value;
  const all: readonly unknown[] = Array.isArray(fields) ? fields : [];
  const isKnown = (part: string) => {
    const [, list = ""] = /^([a-z]+)\[\d{1,5}\]$/.exec(part) ?? [];
    return wordsOfQuestions.has(part) || names.has(part) || lists.has(list);
  };
  const shown = all.filter((one) => typeof one === "string" && one.replace(inQuotes, ".$1").split(".").every(isKnown));
  const leftOut = all.length - shown.length;
  return { ...(shown.length > 0 && { fields: shown as readonly string[] }), ...(leftOut > 0 && { leftOut }) };
}

/** Never throws, whatever was thrown. `names` has those of the collections and fields. */
export function errorShower({
  folder,
  plugins,
  holdsSecret,
  mode,
  names = new Set(),
}: Pick<LoadedApp, "folder" | "plugins" | "holdsSecret"> &
  Partial<Pick<LoadedApp, "mode">> & { readonly names?: ReadonlySet<string> }): (thrown: unknown) => ShownError {
  noteCallsOutside();
  // The app comes first: from its folder on, a path also says which package it is.
  const folders = [folder, ...plugins.map((plugin) => plugin.folder)];
  const show = (found: FoundPlace | undefined): string[] => {
    if (found === undefined || holdsSecret(found.file)) {
      return [];
    }
    const path = found.file.slice(found.folder.length + 1).replaceAll(sep, "/");
    return [`${path}:${found.line}:${found.column}`];
  };
  const showOne = (error: Error, cause: ShownError | undefined, find: ReturnType<typeof placeFinder>): ShownError => {
    const code = codeOf(error);
    const unreached = whyUnreached(error);
    const at = [error, ...callsThatFailed(error)]
      .flatMap((one) => placesOf(one, mostPlaces))
      .flatMap((place) => show(find(place)))
      .slice(0, mostPlaces);
    return {
      ...(code === undefined ? {} : { code }),
      ...fieldsOf(error, names),
      ...(unreached !== undefined && { unreached }),
      at: at.length === 0 ? "not known" : at,
      ...(cause === undefined ? {} : { cause }),
    };
  };
  return (thrown) => {
    const find = placeFinder(folders);
    let shown: ShownError | undefined;
    for (const error of errorsOf(thrown).reverse()) {
      shown = showOne(error, shown, find);
    }
    if (shown !== undefined && mode?.mode === "development") {
      noteSaid(shown, messagesOf(thrown, holdsSecret));
    }
    return shown ?? { at: "not known" };
  };
}

export const namesInModel = ({ collections }: Pick<Model, "collections">): ReadonlySet<string> =>
  new Set(collections.flatMap(({ name, fields }) => [...name.split("."), ...fields.map((field) => field.name)]));
