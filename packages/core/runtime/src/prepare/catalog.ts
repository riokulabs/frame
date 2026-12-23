// The catalog of an app, with the function of each action from code (RFC 20 rules 23 to 26).
import { type Author, allowedFor, makeCatalog } from "@unpublished/actions";
import {
  type ActionDefinition,
  type ActionProblem,
  type Actions,
  type LoadedApp,
  type LoadProblem,
  safeText,
  safeValue,
} from "@unpublished/contracts";
import type { ReadApp } from "@unpublished/kernel";
import type { Model } from "@unpublished/schema";
import type { OwnCode } from "./own-code.ts";

export interface Catalog {
  readonly actions: Actions;
  /** The function of each action from code, by the name of the action. */
  readonly run: ReadonlyMap<string, ActionDefinition["run"]>;
}

/** The step `actions`. */
export function catalogOf(
  model: Model,
  { definitions, places }: OwnCode,
  { config, plugins }: ReadApp,
  loaded: Pick<LoadedApp, "plugins">,
): { ok: true; value: Catalog } | { ok: false; problems: readonly (ActionProblem | LoadProblem)[] } {
  const codeOf = new Map(loaded.plugins.map(({ name, code }) => [name, code]));
  const authors: Author[] = [
    { owner: "app", definitions, places },
    ...plugins.map(({ name, key }) => ({
      ...{ owner: key, package: name, definitions: definitionsIn(codeOf.get(name)) },
      mayWrite: allowedFor(config.mayWrite, name),
    })),
  ];
  const made = makeCatalog(model, authors);
  if (!made.ok) {
    return made;
  }
  const problems = plugins.flatMap((plugin) => notNamed(plugin, made.actions));
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  // `makeCatalog` has checked the form of each, and that no name stands twice.
  const all = authors.flatMap((author) => author.definitions as readonly ActionDefinition[]);
  return { ok: true, value: { actions: made.actions, run: new Map(all.map(({ name, run }) => [name, run])) } };
}

/** Runs no code of the plugin: a getter counts as nothing. */
const storedValue = (holder: object, name: string | number): unknown =>
  Object.getOwnPropertyDescriptor(holder, name)?.value;

/** A list of its own, so that the plugin cannot change it any more. */
function definitionsIn(code: object = {}): readonly unknown[] {
  const list = storedValue(code, "actions");
  return Array.isArray(list)
    ? Array.from({ length: list.length }, (_, index) => readOnce(storedValue(list, index)))
    : [];
}

/** So the name that is checked is also the one under which the function stands, even if the plugin gives a proxy. */
const readOnce = (definition: unknown): unknown =>
  typeof definition === "object" && definition !== null && !Array.isArray(definition)
    ? Object.create(Object.getPrototypeOf(definition), Object.getOwnPropertyDescriptors(definition))
    : definition;

/**
 * The lock file shows the actions that the manifest names. Loading compared these with the code already,
 * but since then the code could have changed its list, or have given another one than here (RFC 20 rule 21).
 */
function notNamed({ name: plugin, key, manifest }: ReadApp["plugins"][number], { catalog }: Actions): LoadProblem[] {
  const inCatalog = new Set(
    catalog.filter(({ owner, source }) => source === "code" && owner === key).map(({ name }) => name),
  );
  const inManifest = new Set(manifest.actions);
  const shown = safeText(plugin);
  const inOne = [...inCatalog, ...inManifest].filter((name) => !(inCatalog.has(name) && inManifest.has(name)));
  return inOne.sort().map((name) => ({
    ...{ code: "plugin.manifest_mismatch", plugins: [plugin], where: [`${shown}: actions[${safeValue(name)}]`] },
    message: inCatalog.has(name)
      ? `The code of ${shown} has the action ${safeText(name)}, and its manifest does not name it.`
      : `The manifest of ${shown} names the action ${safeText(name)}, and its code does not have it.`,
    fix: `tell the author of ${shown}: "actions" in the code is a plain list that never changes, and the manifest has the same names.`,
  }));
}
