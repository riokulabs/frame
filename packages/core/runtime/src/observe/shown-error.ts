// An error as it stands in the log: its code and its places, and nothing that it says (RFC 30 rules 11 and 12).
import { sep } from "node:path";
import type { LoadedApp } from "@unpublished/contracts";
import { errorsOf, type FoundPlace, isOwnCode, placeFinder, placesOf } from "@unpublished/kernel";
import type { ShownError } from "./log.ts";

const mostPlaces = 10;

/** Only its own property, and without running a getter: code of a plugin can put anything there. */
function codeOf(error: Error): string | undefined {
  const code: unknown = Object.getOwnPropertyDescriptor(error, "code")?.value;
  return isOwnCode(code) ? code : undefined;
}

/** Never throws, whatever was thrown. */
export function errorShower({
  folder,
  plugins,
  holdsSecret,
}: Pick<LoadedApp, "folder" | "plugins" | "holdsSecret">): (thrown: unknown) => ShownError {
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
    const at = placesOf(error, mostPlaces).flatMap((place) => show(find(place)));
    return {
      ...(code === undefined ? {} : { code }),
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
    return shown ?? { at: "not known" };
  };
}
