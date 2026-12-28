// What the author of a route should know that saves without anybody being signed in: which records a stranger can change by
// their ID, and which jobs would start there and cannot run.
import { jobHasRole } from "@unpublished/actions";
import { type CatalogAction, type EntryProblem, type Follow, type FollowInput, safeText } from "@unpublished/contracts";
import { newIdAt } from "@unpublished/database";
import type { KnownRoute } from "@unpublished/routes";
import type { Catalog } from "./catalog.ts";

interface About {
  readonly catalog: Pick<Catalog, "actions" | "follows" | "jobs">;
  /** The collections of the app, each with the names of its fields. */
  readonly collections: ReadonlyMap<string, readonly string[]>;
  readonly routes: readonly KnownRoute[];
}
/** What a route changes, with every action that it calls, and every one that these call. */
interface Reach {
  readonly route: KnownRoute;
  readonly own: CatalogAction;
  readonly collections: ReadonlySet<string>;
  readonly events: ReadonlySet<string>;
}

const words = ["created", "updated", "deleted", "restored"];

export function notesOnOpenChanges({ catalog, collections, routes }: About): readonly EntryProblem[] {
  const actions = new Map(catalog.actions.catalog.map((action) => [action.name, action]));
  const reaches = routes.flatMap((route) => {
    const own = route.isOpen && route.action !== undefined ? actions.get(route.action) : undefined;
    return own === undefined ? [] : [reachOf(route, own, actions, [...collections.keys()])];
  });
  return [
    ...reaches.filter(({ route }) => route.signed === undefined).flatMap(changesNamed),
    ...reaches.flatMap((reach) => jobsWithoutRole(reach, catalog, collections)),
  ];
}

function reachOf(
  route: KnownRoute,
  own: CatalogAction,
  actions: ReadonlyMap<string, CatalogAction>,
  collections: readonly string[],
): Reach {
  const reached = new Set([own]);
  for (const action of reached) {
    for (const name of action.calls) {
      const called = actions.get(name);
      if (called !== undefined) {
        reached.add(called); // The loop comes to it too.
      }
    }
  }
  // `writes` names a collection or one of its fields, and a step stands below the name of its collection.
  const collectionOf = (name: string) => collections.find((one) => name === one || name.startsWith(`${one}.`));
  const changed = [...reached].flatMap(({ name, source, writes }) => [
    ...writes.map(collectionOf),
    source === "code" ? undefined : collectionOf(name),
  ]);
  const known = new Set(changed.filter((name) => name !== undefined));
  const events = [
    ...[...known].flatMap((name) => words.map((word) => `${name}.${word}`)),
    ...[...reached].flatMap(({ emits }) => emits),
  ];
  return { route, own, collections: known, events: new Set(events) };
}

/** An ID stands in links and in mails, so whoever has one is not therefore allowed to change the record. */
function changesNamed({ route, own, collections }: Reach): readonly EntryProblem[] {
  const named = Object.entries(own.input).filter(([, { type, settings }]) => {
    const { collection } = settings as { readonly collection?: unknown };
    return type === "id" && typeof collection === "string" && collections.has(collection);
  });
  if (named.length === 0) {
    return [];
  }
  const fields = named.map(([name]) => safeText(name)).join(", ");
  return [
    {
      code: "route.changes_named",
      message: `Anybody who knows an ID can change that record here: ${safeText(route.name)}, with ${fields}.`,
      where: [safeText(route.file)],
      fix: "let only members call it, or take the ID out. An ID is no proof of who somebody is.",
    },
  ];
}

/** Nobody is signed in there, so such a job has no rights, and everything that the route has changed is taken back. */
function jobsWithoutRole(
  { route, events }: Reach,
  { follows, jobs }: About["catalog"],
  collections: About["collections"],
): readonly EntryProblem[] {
  const fieldsFor = (event: string) => {
    const end = event.lastIndexOf(".");
    return words.includes(event.slice(end + 1)) ? collections.get(event.slice(0, end)) : undefined;
  };
  const byDefinition = new Map([...jobs.values()].map((job) => [job.definition, job]));
  const started = [...events].flatMap((event) =>
    (follows.get(event) ?? []).flatMap(({ file, follow }) =>
      startedBy(follow, event, fieldsFor(event)).map((definition) => ({
        event,
        file,
        job: byDefinition.get(definition),
      })),
    ),
  );
  const without = started.flatMap(({ event, file, job }) =>
    job === undefined || jobHasRole(job) ? [] : [{ event, file, name: job.name }],
  );
  return [...Map.groupBy(without, ({ name }) => name)].map(([name, all]) => ({
    code: "job.needs_role",
    message: `The job ${safeText(name)} follows ${[...new Set(all.map(({ event }) => safeText(event)))].join(", ")}, and ${safeText(route.name)} can cause that with nobody signed in. Without a role of its own, the job cannot run, and nothing is saved there.`,
    where: [...new Set(all.map(({ file }) => safeText(file)))],
    fix: "write runsAs in the job, with a role that may do what it needs.",
  }));
}

/**
 * What this code starts for an event like a real one. For a change of a record it is called twice: once as if every field had
 * changed, and once as if none had, because it may ask for one of them. One behind another condition is not found.
 */
function startedBy(follow: Follow, name: string, fields: readonly string[] | undefined): readonly object[] {
  const started = new Set<object>();
  const later = (job: object) => {
    started.add(job);
  };
  for (const changed of fields === undefined ? [[]] : [fields, []]) {
    const now = new Date();
    const event = Object.freeze({
      name,
      record: newIdAt(now),
      version: 1,
      at: now.toISOString(),
      changed: Object.freeze([...changed].sort()),
    });
    try {
      const answer: unknown = follow(Object.freeze({ event, later: later as FollowInput["later"] }));
      if (answer instanceof Promise) {
        answer.catch(() => {}); // Nobody waits for it, and it must not end the process. A real event says that it is wrong.
      }
    } catch {
      // It may need a real one. What it started until then counts.
    }
  }
  return [...started];
}
