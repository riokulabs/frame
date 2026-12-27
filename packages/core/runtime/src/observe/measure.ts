// The time that the code of an app says something takes, for the line of a slow request.
import { isPromise } from "node:util/types";
import type { Measure } from "@unpublished/contracts";
import { enterPart, timeOfNow } from "@unpublished/database";
import { isTextOfApp, type KnownToApp } from "./app-log.ts";
import { faultCodeIn } from "./failed-codes.ts";

const longestName = 60;
/** For a name that is not written out in the code, because it could be what a customer typed. */
export const otherName = "other";

/** Hears of each one, also of those in a job. */
export type MeasureTold = (name: string, tookMs: number, hasFailed: boolean) => void;

/** It changes nothing about what the code gives or throws, and nothing about whether somebody waits for its promise. */
export function makeMeasure(known: Omit<KnownToApp, "show">, told?: MeasureTold): Measure {
  const measure = <Given>(name: unknown, run: () => Given): Given => {
    const time = timeOfNow(); // A job and a command have none.
    const shown = isTextOfApp(known, name) && name.length <= longestName ? name : otherName;
    const part = enterPart({ kind: "measure", name: shown });
    if (time === undefined && told === undefined && part === undefined) {
      return run();
    }
    const ofTime = time?.measure(shown);
    const began = performance.now();
    const hasEnded = (thrown?: { readonly error: unknown }) => {
      ofTime?.();
      part?.end({ failed: thrown && faultCodeIn(thrown.error) });
      told?.(shown, performance.now() - began, thrown !== undefined);
    };
    let given: Given;
    try {
      given = part === undefined ? run() : part.inside(run);
    } catch (error) {
      hasEnded({ error });
      throw error;
    }
    if (isPromise(given)) {
      return given.then(
        (value) => {
          hasEnded();
          return value;
        },
        (error: unknown) => {
          hasEnded({ error });
          throw error;
        },
      ) as Given;
    }
    hasEnded();
    return given;
  };
  return measure as Measure;
}
