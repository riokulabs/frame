// What the author of a route should know that saves without anybody being signed in: which records a stranger can change by
// their ID, and which jobs would start there and cannot run.
import type { CatalogAction, EntryProblem } from "@unpublished/contracts";
import { safeText } from "@unpublished/contracts";
import type { KnownRoute } from "@unpublished/routes";
import type { Catalog } from "./catalog.ts";

interface About {
  readonly catalog: Pick<Catalog, "actions" | "follows" | "jobs">;
  /** The names of all collections of the app. */
  readonly collections: readonly string[];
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
    return own === undefined ? [] : [reachOf(route, own, actions, collections)];
  });
  return [
    ...reaches.filter(({ route }) => route.signed === undefined).flatMap(changesNamed),
    ...reaches.flatMap((reach) => jobsWithoutRole(reach, catalog)),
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
function jobsWithoutRole({ route, events }: Reach, { follows, jobs }: About["catalog"]): readonly EntryProblem[] {
  const byDefinition = new Map([...jobs.values()].map((job) => [job.definition, job]));
  const started = [...events].flatMap((event) =>
    (follows.get(event) ?? []).flatMap(({ file, follow }) =>
      startedBy(follow, event).map((definition) => ({ event, file, job: byDefinition.get(definition) })),
    ),
  );
  const without = started.flatMap(({ event, file, job }) =>
    job === undefined || job.runsAs !== undefined ? [] : [{ event, file, name: job.name }],
  );
  return [...Map.groupBy(without, ({ name }) => name)].map(([name, all]) => ({
    code: "job.needs_role",
    message: `The job ${safeText(name)} follows ${[...new Set(all.map(({ event }) => safeText(event)))].join(", ")}, and ${safeText(route.name)} can cause that with nobody signed in. Without a role of its own, the job cannot run, and nothing is saved there.`,
    where: [...new Set([safeText(route.file), ...all.map(({ file }) => safeText(file))])],
    fix: 'write runsAs in the job, with a role that may do what it needs.',
  }));
}

/** What it starts for an invented event. It runs again in every try of a change, so once more does no harm. */
function startedBy(follow: (given: never) => unknown, name: string): readonly object[] {
  const started: object[] = [];
  const event = { name, record: crypto.randomUUID(), version: 1, at: new Date().toISOString(), changed: [] };
  const later = (job: object) => {
    started.push(job);
  };
  try {
    follow({ event, later } as never);
  } catch {
    // It may need a real one. What it started until then counts.
  }
  return started;
}
