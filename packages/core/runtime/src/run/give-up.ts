// What `job.giveUp` does: it ends the job for good. Its text and its values go the way of `log.error`, so the same things are
// left out of them. Only a text that the app's own code has is kept with the job.
import type { JobTry } from "@unpublished/contracts";
import { JobEnded } from "@unpublished/jobs";
import { type AppEntry, errorShower, makeAppLog, type OnlyForWindow } from "../observe/observe.ts";
import { knownToApp, type LoggingApp } from "../open/open.ts";

/** What the code said when it gave up. */
export interface GivenUpWith {
  readonly entry: AppEntry;
  /** In development alone. */
  readonly leftOut?: OnlyForWindow | undefined;
}

export class GivenUp extends JobEnded {
  readonly given: GivenUpWith | undefined;

  constructor(message: string, given: GivenUpWith | undefined) {
    super("job.given_up", message, { reason: given?.entry.text });
    this.given = given;
  }
}

/** Call it once for each app. What it gives makes a `giveUp` for the jobs of one owner. */
export function giveUpIn(app: LoggingApp): (owner: string) => JobTry["giveUp"] {
  const known = knownToApp(app, errorShower(app.app));
  const isDevelopment = app.app.mode.mode === "development";
  return (owner) => (text: unknown, values?: unknown) => {
    let given: GivenUpWith | undefined;
    const log = makeAppLog({
      ...{ known, isDevelopment, mayShow: owner === "app" },
      write(entry, leftOut) {
        given = { entry, leftOut };
      },
    });
    (log.error as (text: unknown, values: unknown) => void)(text, values);
    // Whatever was given: the job ends here, and is not tried again because its text was wrong.
    throw new GivenUp(typeof text === "string" ? text : "The job gave up.", given);
  };
}
