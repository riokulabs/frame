// The catalog of an app: its actions with the function of each one from code, its hooks and its jobs.
import {
  type Author,
  allowedFor,
  checkHooks,
  type HookProblem,
  makeCatalog,
  type RestingHook,
} from "@unpublished/actions";
import {
  type ActionDefinition,
  type ActionProblem,
  type Actions,
  closestName,
  type EntryProblem,
  type LoadedApp,
  type LoadProblem,
  safeText,
  safeValue,
} from "@unpublished/contracts";
import { type JobProblem, type KnownJob, makeJobs } from "@unpublished/jobs";
import type { ReadApp } from "@unpublished/kernel";
import type { Model } from "@unpublished/schema";
import type { OwnCode } from "./own-code.ts";

export interface Catalog {
  readonly actions: Actions;
  /** The function of each action from code, by the name of the action. */
  readonly run: ReadonlyMap<string, ActionDefinition["run"]>;
  readonly hooks: readonly OwnedHook[];
  /** By their names. */
  readonly jobs: ReadonlyMap<string, KnownJob>;
  /** Those that never run, because the plugin that they are about is not enabled. Whoever starts the app names them. */
  readonly resting: readonly RestingHook[];
}
export interface OwnedHook {
  /** `app`, or the key of a plugin. */
  readonly owner: string;
  readonly package?: string;
  /** The file of a hook of the app. */
  readonly place?: string;
  /** What the app lets this plugin write. */
  readonly mayWrite?: readonly string[];
  readonly hook: unknown;
}

interface NoCatalog {
  readonly ok: false;
  readonly problems: readonly (ActionProblem | LoadProblem | HookProblem | JobProblem | EntryProblem)[];
  /** The one that there would be with every yes, if nothing else is missing. Only for looking for more problems. */
  readonly withEveryYes?: Actions["catalog"];
}

const closeTo = (name: string, others: readonly string[]) => {
  const closeInMayWrite = closestName(name, others);
  return closeInMayWrite === undefined ? {} : { closeInMayWrite };
};

/** The step `actions`. */
export function catalogOf(
  model: Model,
  own: OwnCode,
  { config, plugins }: ReadApp,
  loaded: Pick<LoadedApp, "plugins" | "holdsSecret">,
): { ok: true; value: Catalog } | NoCatalog {
  const { definitions, places, exports, hooks: ownHooks } = own;
  const codeOf = new Map(loaded.plugins.map(({ name, code }) => [name, code]));
  const others = Object.keys(config.mayWrite ?? {}).filter((name) => plugins.every((plugin) => plugin.name !== name));
  const authors: Author[] = [
    { owner: "app", definitions: definitions.map(readOnce), places, exports },
    ...plugins.map(({ name, key }) => ({
      ...{ owner: key, package: name, definitions: definitionsIn(codeOf.get(name), "actions") },
      mayWrite: allowedFor(config.mayWrite, name),
      ...closeTo(name, others),
    })),
  ];
  const jobs = makeJobs(
    model,
    [
      { owner: "app", ...own.jobs, definitions: own.jobs.definitions.map(readOnce) },
      ...plugins.map(({ name, key }) => ({
        owner: key,
        package: name,
        definitions: definitionsIn(codeOf.get(name), "jobs"),
      })),
    ],
    loaded.holdsSecret,
  );
  const made = makeCatalog(model, authors, loaded.holdsSecret, jobs.names);
  const lost = lostIn(own, loaded.holdsSecret);
  if (!made.ok || !jobs.ok || lost.length > 0) {
    const problems = [...(made.ok ? [] : made.problems), ...(jobs.ok ? [] : jobs.problems), ...lost];
    const asked =
      jobs.ok && lost.length === 0
        ? makeCatalog(model, withEveryYes(model, authors), loaded.holdsSecret, jobs.names)
        : undefined;
    return { ok: false, problems, ...(asked?.ok === true ? { withEveryYes: asked.actions.catalog } : {}) };
  }
  const hooks: OwnedHook[] = [
    ...ownHooks.map(({ place, hook }) => ({ owner: "app", place, hook: readOnce(hook) })),
    ...plugins.flatMap(({ name, key }) =>
      definitionsIn(codeOf.get(name), "hooks").map((hook) => ({
        ...{ owner: key, package: name, mayWrite: allowedFor(config.mayWrite, name), hook },
      })),
    ),
  ];
  const { holdsSecret } = loaded;
  const problems = plugins.flatMap((plugin) => [
    ...notNamed(plugin, "actions", actionsOf(plugin, made.actions.catalog), holdsSecret),
    ...notNamed(plugin, "jobs", jobsOf(plugin, jobs.jobs), holdsSecret),
    ...otherHooks(plugin, hooks, holdsSecret),
  ]);
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const checked = checkHooks({
    model,
    actions: made.actions,
    plugins: plugins.map(({ key }) => key),
    hooks,
    holdsSecret: loaded.holdsSecret,
  });
  if (!checked.ok) {
    return checked;
  }
  // `makeCatalog` has checked the form of each, and that no name stands twice.
  const all = authors.flatMap((author) => author.definitions as readonly ActionDefinition[]);
  const run = new Map(all.map(({ name, run }) => [name, run]));
  return { ok: true, value: { actions: made.actions, run, hooks, jobs: jobs.jobs, resting: checked.resting } };
}

const withEveryYes = ({ collections, core }: Model, authors: readonly Author[]): Author[] =>
  authors.map((author) => ({ ...author, mayWrite: [...collections, ...core].map(({ name }) => name) }));

/** What was defined and no file exports has no effect. Nobody would notice that (RFC 20 rule 15). */
function lostIn(
  { defined, exported }: OwnCode,
  holdsSecret: LoadedApp["holdsSecret"],
): (ActionProblem | HookProblem | JobProblem | EntryProblem)[] {
  return defined
    .filter(({ definition }) => !exported.has(definition))
    .map(({ kind, name, file }) => {
      const shown = typeof name === "string" && !holdsSecret(name) ? [name] : [];
      const problem = {
        message: `This file defines the ${[kind, ...shown.map(safeValue)].join(" ")}, and no file in ${kind}s/ exports it.`,
        where: [safeText(file)],
        fix: `export it from a file in ${kind}s/, or take it out. What several of them share is a plain object or a function, and no finished definition.`,
      };
      if (kind === "action") {
        return { code: "action.invalid_definition", actions: shown, ...problem };
      }
      const codes = { hook: "action.invalid_hook", job: "job.invalid_definition", route: "route.invalid" } as const;
      return { code: codes[kind], ...problem };
    });
}

/** Runs no code of the plugin: a getter counts as nothing. */
export const storedValue = (holder: object, name: string | number): unknown =>
  Object.getOwnPropertyDescriptor(holder, name)?.value;

/** A list of its own, so that the plugin cannot change it any more. */
function definitionsIn(code: object | undefined, field: "actions" | "hooks" | "jobs"): readonly unknown[] {
  const list = storedValue(code ?? {}, field);
  return Array.isArray(list)
    ? Array.from({ length: list.length }, (_, index) => readOnce(storedValue(list, index)))
    : [];
}

/**
 * So the name that is checked is also the one under which the function stands, and the lists that are compared are those
 * that count, even if the author gives a proxy or changes them later. Nothing for a proxy that throws.
 */
function readOnce(definition: unknown): unknown {
  try {
    if (typeof definition !== "object" || definition === null || Array.isArray(definition)) {
      return definition;
    }
    const properties = Object.getOwnPropertyDescriptors(definition) as PropertyDescriptorMap;
    for (const property of Object.values(properties).filter(({ value }) => Array.isArray(value))) {
      property.value = Object.defineProperties([], Object.getOwnPropertyDescriptors(property.value));
    }
    return Object.create(Object.getPrototypeOf(definition), properties);
  } catch {
    return undefined;
  }
}

const leftOut = "The text of the problem is left out, because it contains a secret.";

type Plugin = ReadApp["plugins"][number];
const actionsOf = ({ key }: Plugin, catalog: Actions["catalog"]) =>
  catalog.filter(({ owner, source }) => source === "code" && owner === key).map(({ name }) => name);
const jobsOf = ({ key }: Plugin, jobs: Catalog["jobs"]) =>
  [...jobs.values()].filter(({ owner }) => owner === key).map(({ name }) => name);

/**
 * The lock file shows the actions that the manifest names. Loading compared these with the code already,
 * but since then the code could have changed its list, or have given another one than here (RFC 20 rule 21).
 * The same for jobs.
 */
function notNamed(
  { name: plugin, manifest }: Plugin,
  field: "actions" | "jobs",
  names: readonly string[],
  holdsSecret: LoadedApp["holdsSecret"],
): LoadProblem[] {
  const what = field.slice(0, -1);
  const inCatalog = new Set(names);
  const inManifest = new Set(manifest[field]);
  const shown = safeText(plugin);
  const inOne = [...inCatalog, ...inManifest].filter((name) => !(inCatalog.has(name) && inManifest.has(name)));
  return inOne.sort().map((name) => ({
    ...{ code: "plugin.manifest_mismatch", plugins: [plugin] },
    where: [holdsSecret(name) ? shown : `${shown}: ${field}[${safeValue(name)}]`],
    message: holdsSecret(name)
      ? leftOut
      : inCatalog.has(name)
        ? `The code of ${shown} has the ${what} ${safeText(name)}, and its manifest does not name it.`
        : `The manifest of ${shown} names the ${what} ${safeText(name)}, and its code does not have it.`,
    fix: `tell the author of ${shown}: "${field}" in the code is a plain list that never changes, and the manifest has the same names.`,
  }));
}

/** The same for hooks, with all that the manifest says of each (RFC 23 rule 19). */
function otherHooks(
  { name: plugin, manifest }: ReadApp["plugins"][number],
  hooks: readonly OwnedHook[],
  holdsSecret: LoadedApp["holdsSecret"],
): LoadProblem[] {
  const inCode = new Map(hooks.filter((entry) => entry.package === plugin).flatMap(({ hook }) => shownAs(hook)));
  const inManifest = new Map((manifest.hooks ?? []).flatMap(shownAs));
  const shown = safeText(plugin);
  const others = [...new Set([...inCode.keys(), ...inManifest.keys()])].filter(
    (id) => inCode.get(id) !== inManifest.get(id),
  );
  return others.sort().map((id) => ({
    ...{ code: "plugin.manifest_mismatch", plugins: [plugin] },
    where: [holdsSecret(id) ? shown : `${shown}: hooks[${safeValue(id)}]`],
    message: holdsSecret(id)
      ? leftOut
      : `The code of ${shown} and its manifest do not say the same about the hook ${safeText(id)}.`,
    fix: `tell the author of ${shown}: "hooks" in the code is a plain list that never changes, and the manifest says the same.`,
  }));
}

/** The ID of a hook, if it can be read, and one text for all that the manifest says of it. */
function shownAs(hook: unknown): [id: string, said: string][] {
  const read = (name: string) => (typeof hook === "object" && hook !== null ? storedValue(hook, name) : undefined);
  const textsIn = (name: string) => {
    const list = read(name);
    return Array.isArray(list) ? [...new Set(list.filter((text) => typeof text === "string"))].sort() : [];
  };
  const [id, on, at] = [read("id"), read("on"), read("at")];
  const said = JSON.stringify([`${on}`, `${at}`, textsIn("writes"), textsIn("calls"), textsIn("emits")]);
  return typeof id === "string" ? [[id, said]] : [];
}
