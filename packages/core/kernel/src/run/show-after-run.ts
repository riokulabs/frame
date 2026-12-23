// What a report shows of an error once the app has run: nothing that the error says (RFC 11 rules 41 to 43).
import type { LoadedApp } from "@unpublished/contracts";
import { attempt, errorsOf, placeOf, type ShownError, secretPlace, unknownPlace } from "../show-error.ts";
import { shownPath } from "../shown.ts";
import { placeFinder } from "./find-place.ts";
import { isOwnCode } from "./own-codes.ts";

const codeOf = (error: Error): unknown => attempt(() => (error as { code?: unknown }).code, undefined);

/** Neither a message nor a name, no other property and no thrown value: each can hold what a customer typed. */
export function showAfterRun(app: LoadedApp, thrown: unknown): ShownError {
  const findPlace = placeFinder([app.folder, ...app.plugins.map(({ folder }) => folder)]);
  const showPlace = (error: Error): string => {
    const named = placeOf(error);
    const found = named === undefined ? undefined : findPlace(named);
    if (found === undefined) {
      return unknownPlace;
    }
    const shown = `${shownPath(found.file)}:${found.line}:${found.column}`;
    return app.holdsSecret(shown) ? secretPlace : shown;
  };
  const errors = errorsOf(thrown);
  const codes = errors.flatMap((error, index) => {
    const code = codeOf(error);
    return isOwnCode(code) ? [`${index === 0 ? "Its code" : "The code of a cause"} is ${code}.`] : [];
  });
  return {
    text: ["The text of the error is left out, because the app was running.", ...codes].join("\n"),
    places: errors.length === 0 ? [unknownPlace] : errors.map(showPlace),
  };
}
