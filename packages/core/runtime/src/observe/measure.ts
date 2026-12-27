// The time that the code of an app says something takes, for the line of a slow request.
import { isPromise } from "node:util/types";
import type { Measure } from "@unpublished/contracts";
import { timeOfNow } from "@unpublished/database";
import { isTextOfApp, type KnownToApp } from "./app-log.ts";

const longestName = 60;
/** For a name that is not written out in the code, because it could be what a customer typed. */
export const otherName = "other";

/** Hears of each one, also of those in a job. */
export type MeasureTold = (name: string, tookMs: number, hasFailed: boolean) => void;

/** It changes nothing about what the code gives or throws, and nothing about whether somebody waits for its promise. */
export function makeMeasure(known: Omit<KnownToApp, "show">, told?: MeasureTold): Measure {
  const measure = <Given>(name: unknown, run: () => Given): Given => {
    const time = timeOfNow(); // A job and a command have none.
    if (time === undefined && told === undefined) {
      return run();
    }
    const shown = isTextOfApp(known, name) && name.length <= longestName ? name : otherName;
    const ofTime = time?.measure(shown);
    const began = performance.now();
    const hasEnded = (hasFailed: boolean) => {
      ofTime?.();
      told?.(shown, performance.now() - began, hasFailed);
    };
    let given: Given;
    try {
      given = run();
    } catch (error) {
      hasEnded(true);
      throw error;
    }
    if (isPromise(given)) {
      return given.then(
        (value) => {
          hasEnded(false);
          return value;
        },
        (error: unknown) => {
          hasEnded(true);
          throw error;
        },
      ) as Given;
    }
    hasEnded(false);
    return given;
  };
  return measure as Measure;
}
