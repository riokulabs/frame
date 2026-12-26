// Reads what of the app follows an event, and reports every mistake in it before the app starts.
import type { Follows } from "@unpublished/actions";
import {
  type CatalogAction,
  closestName,
  type EntryProblem,
  type LoadedApp,
  type OnDefinition,
  safeText,
  safeValue,
} from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import type { OwnCode } from "./own-code.ts";

const mostEvents = 20;
/** What every collection of the app has, once for each record in a change. */
const ofEachCollection = ["created", "updated", "deleted", "restored"];

type Read =
  { readonly ok: true; readonly follows: Follows } | { readonly ok: false; readonly problems: EntryProblem[] };
type Mistake = Omit<EntryProblem, "where"> & { readonly entry: "events" | "follow" };

export function readFollows(
  { collections }: Pick<Model, "collections">,
  catalog: readonly CatalogAction[],
  { entries }: Pick<OwnCode, "entries">,
  holdsSecret: LoadedApp["holdsSecret"],
): Read {
  const known = new Set([
    ...catalog.flatMap(({ emits }) => emits),
    ...collections
      .filter(({ scope }) => scope === "workspace")
      .flatMap(({ name }) => ofEachCollection.map((word) => `${name}.${word}`)),
  ]);
  const own = entries
    .filter(({ kind }) => kind === "on")
    .map(({ definition, file, exportedAs }) => ({ ...(definition as OnDefinition), file, exportedAs }));
  const problems = own.flatMap(({ events, follow, file, exportedAs }) =>
    [...mistakeInCode(follow), ...mistakesInEvents(events, known, holdsSecret)].map(({ entry, ...mistake }) => ({
      ...mistake,
      where: [`${safeText(file)}: ${safeText(exportedAs)}: ${entry}`],
    })),
  );
  const all = own.flatMap(({ events, follow, file }) =>
    [events].flat().map((event) => ({ event, code: { file, follow } })),
  );
  const byEvent = Map.groupBy(all, ({ event }) => event);
  const follows = new Map([...byEvent].map(([event, codes]) => [event, codes.map(({ code }) => code)]));
  return problems.length > 0 ? { ok: false, problems } : { ok: true, follows };
}

function mistakeInCode(follow: unknown): readonly Mistake[] {
  const message = "What follows an event is no function.";
  const fix = "write a function, such as ({ event, later }) => later(sendReceipt, { invoice: event.record }).";
  return typeof follow === "function" ? [] : [{ code: "job.invalid_definition", entry: "follow", message, fix }];
}

function mistakesInEvents(
  events: unknown,
  known: ReadonlySet<string>,
  holdsSecret: LoadedApp["holdsSecret"],
): readonly Mistake[] {
  const names = [events].flat();
  const isList = names.length >= 1 && names.length <= mostEvents && new Set(names).size === names.length;
  if (!isList || !names.every((name) => typeof name === "string")) {
    const fix = `write one name such as "invoice.paid", or a list of 1 to ${mostEvents} without a repeat.`;
    return [{ code: "job.invalid_definition", entry: "events", message: "These are no names of events.", fix }];
  }
  const shown = [...known].filter((name) => !holdsSecret(name));
  return names
    .filter((name) => !known.has(name))
    .map((name) => {
      const what = holdsSecret(name) ? "An event with a secret in its name" : `The event ${safeValue(name)}`;
      const near = closestName(name, shown);
      return {
        ...{ code: "job.unknown_event", entry: "events" },
        message: `${what} is one that nothing in this app has, so nothing would follow.`,
        fix: near === undefined ? anyEvent : `write ${safeValue(near)}.`,
      };
    });
}
const anyEvent =
  'write one that an action or a transition names, or "created", "updated", "deleted" or "restored" behind the name of a collection.';
