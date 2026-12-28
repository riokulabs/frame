// What the caller hears if the changes of an action cannot be saved at its end. Its code is over by then, so none can catch it.
import type { CatalogAction } from "@unpublished/contracts";
import { DataError, RaisedDataError, RefusedWriteError, TakenError } from "@unpublished/data";
import { isPlain } from "../plain-object.ts";
import { type ActionFailure, failureOfData, refused } from "./answer.ts";
import { reportTooMany } from "./chain.ts";
import { type ActionRequest, Ended, failed, type World } from "./perform.ts";
import { refusedAtEnd } from "./steps.ts";

export function endOfSave(world: World, action: CatalogAction, { input, job }: ActionRequest, error: unknown): never {
  if (reportTooMany(world, action, error, job?.upTo)) {
    throw new Ended(refused(error.code, error.message));
  }
  if (error instanceof TakenError) {
    throw new Ended(takenIn(action, isPlain(input) ? (input as Readonly<Record<string, unknown>>) : {}, error));
  }
  if (error instanceof RefusedWriteError || (error instanceof DataError && error.code === "input.invalid")) {
    // Only an action of the model gives the caller's input to the record as it is. Otherwise, code asked for so much.
    throw new Ended(action.source === "code" ? failed(world, action, error) : failureOfData(error, action));
  }
  return refusedAtEnd(error, action);
}

/**
 * Only fields that the caller has sent, so it tells nothing that they did not know. A restore sends none: there it is the fields
 * of the record that they asked for, if that one cannot come back. Nobody hears what is in the way.
 */
function takenIn(action: CatalogAction, input: Readonly<Record<string, unknown>>, error: TakenError): ActionFailure {
  const { code, message, refused: records } = error;
  const target = action.target === undefined ? undefined : input[action.target];
  const isRestore = action.source !== "code" && action.restores.length > 0;
  const own = isRestore ? records.get(String(target)) : [...records.values()].flat();
  const fields = [...new Set(own)].filter((name) => isRestore || Object.hasOwn(input, name));
  return failureOfData(new RaisedDataError(code, message, fields), action);
}
