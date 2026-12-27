// The time that the code of an app says something takes, for the line of a slow request.
import { isPromise } from "node:util/types";
import type { Measure } from "@unpublished/contracts";
import { timeOfNow } from "@unpublished/database";
import { isTextOfApp, type KnownToApp } from "./app-log.ts";

const longestName = 60;
/** For a name that is not written out in the code, because it could be what a customer typed. */
export const otherName = "other";

/** It changes nothing about what the code gives or throws, and nothing about whether somebody waits for its promise. */
export function makeMeasure(known: Omit<KnownToApp, "show">): Measure {
  const measure = <Given>(name: unknown, run: () => Given): Given => {
    const time = timeOfNow(); // A job and a command have none.
    if (time === undefined) {
      return run();
    }
    const hasEnded = time.measure(isTextOfApp(known, name) && name.length <= longestName ? name : otherName);
    let given: Given;
    try {
      given = run();
    } catch (error) {
      hasEnded();
      throw error;
    }
    if (isPromise(given)) {
      return given.finally(hasEnded) as Given;
    }
    hasEnded();
    return given;
  };
  return measure as Measure;
}
