// Runs the code that says which jobs follow an event, while the change is saved: after all of it is checked, and before anything
// of it is written.
import type { Follow } from "@unpublished/contracts";
import { DataError, type Happened, type NamedRecord, type Save } from "@unpublished/data";
import { refused } from "./answer.ts";
import type { Enqueued, Following, ToLookUp } from "./later.ts";
import { type Call, Ended, failed } from "./perform.ts";

/** By the name of an event, in the order in which they run. */
export type Follows = ReadonlyMap<string, readonly FollowCode[]>;
export interface FollowCode {
  /** The file of the app, or the package of a plugin and the place in its list, for the report. */
  readonly file: string;
  readonly follow: Follow;
  /** `app`, or the key of the plugin that brings it. */
  readonly owner: string;
  /** The fields whose names a plugin may hear. Absent: all. */
  readonly hears?: ReadonlySet<string>;
}

/** Gives the records that somebody has to be allowed to read before these jobs are saved. */
export function startFollowing(
  {
    world,
    action,
    now,
    save,
  }: Pick<Call, "world" | "action"> & { readonly now: string; readonly save: Pick<Save, "hasRead"> },
  happened: readonly Happened[],
  { after }: Pick<Enqueued, "after">,
): readonly ToLookUp[] {
  return happened.flatMap(({ name, record, version, changed, isOfChange, by }) => {
    const all = world.follows?.get(name) ?? [];
    if (all.length === 0) {
      return [];
    }
    const owner = (by === undefined ? undefined : world.byName.get(by)?.owner) ?? "app";
    const collection = name.slice(0, name.lastIndexOf("."));
    const isKnown = (one: NamedRecord) => isOfChange || (one.collection === collection && save.hasRead(one));
    return all.flatMap(({ file, follow, owner: follower, hears }) => {
      const following = after({ action: action.name, event: name, record, isKnown, owner, follower });
      const heard = changed.filter((field) => hears?.has(field) !== false);
      const event = Object.freeze({ name, record, version, at: now, changed: Object.freeze(heard) });
      const error = runOne(follow, event, following);
      if (error !== undefined) {
        throw new Ended(answerFor(error, { world, action }, name, file));
      }
      return following.named();
    });
  });
}

/** Gives its first error, also if the code caught it. */
function runOne(follow: Follow, event: Parameters<Follow>[0]["event"], { later }: Following): Error | undefined {
  let isOver = false;
  let first: Error | undefined;
  const note = (error: unknown) => {
    first ??= error instanceof Error ? error : new Error("Something that is no error was thrown.");
    return error;
  };
  try {
    const given = Object.freeze({
      event,
      later: ((...given) => {
        if (isOver) {
          throw new TypeError("This event is over, and its jobs are saved. Nothing more can follow it.");
        }
        try {
          later(...given);
        } catch (error) {
          throw note(error);
        }
      }) as typeof later,
    });
    const answer: unknown = follow(given);
    if (answer instanceof Promise) {
      answer.catch(() => {}); // Nobody waits for it, and it must not end the process.
      note(new TypeError("It gave a promise. It runs while the change is saved, so it cannot wait for anything."));
    }
  } catch (error) {
    note(error);
  } finally {
    isOver = true;
  }
  return first;
}

function answerFor(error: Error, { world, action }: Pick<Call, "world" | "action">, event: string, file: string) {
  if (error instanceof DataError) {
    return refused(error.code, error.message); // Too many jobs in one chain, which the report has already.
  }
  const what = `could not be saved, because the code in ${file} that follows ${event} failed`;
  const fix = "look at this code. It may only start jobs, and nothing of the change was saved.";
  return failed(world, action, error, "action.failed", { what, fix });
}
