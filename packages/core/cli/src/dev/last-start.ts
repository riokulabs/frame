// What `dev` says of a new start: only what was not the same at the last one that ran.
import type { WindowEvent } from "@unpublished/contracts";

const ofStart = /^(?:start\.|window\.link$|security\.)/u;

/** `target` is the name of the database, if somebody is there to read it. */
export class LastStart {
  #ran: ReadonlySet<string> = new Set();

  /** Gives a function for the events of one new start, which says whether somebody has to see an event. */
  next(target: string | undefined): (event: WindowEvent) => boolean {
    const told = new Set<string>();
    return ({ event, plugin, values }) => {
      if (event === "app.running") {
        this.#ran = told; // Not before: a start that fails leaves the old app as it was.
      }
      if (!ofStart.test(event)) {
        return true;
      }
      const thing = JSON.stringify([event, plugin, values, event === "start.database" ? target : undefined]);
      told.add(thing);
      return !this.#ran.has(thing);
    };
  }
}
