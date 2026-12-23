// Whether what a hook stands on is there, and what its author could have meant (RFC 23 rules 16 and 17).
import { type Actions, safeText } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import { inside, oneOf, splitName } from "../catalog/catalog.ts";
import { isOfCore } from "../core-actions.ts";
import { type HookDraft, keyOf } from "./read-hook.ts";

interface World {
  readonly model: Model;
  readonly actions: Actions;
  /** The keys of all enabled plugins. */
  readonly plugins: readonly string[];
}

/** Its key, its collection, and an action or a field. What belongs to the app has only one dot. */
const isOfPlugin = /^[a-z][a-z0-9-]*\.[^.]+\.[^.]/;

/** Rule 17: what `on` names has to be there. Gives the hooks on something of a plugin that is not enabled. */
export function checkOn({ model, actions, plugins }: World, drafts: readonly HookDraft[]): HookDraft[] {
  const namesWhere = (core: boolean) =>
    new Set(actions.catalog.filter((action) => isOfCore(action) === core).map(({ name }) => name));
  // Those of the framework are in no message as what could be meant.
  const [ofCore, names] = [namesWhere(true), namesWhere(false)];
  const fields = new Set(
    model.collections.flatMap(({ owner, name, fields }) =>
      // A field that a plugin adds to a collection of others has the key of the plugin in front.
      fields.map((field) => [name, ...(field.owner === owner ? [] : [field.owner]), field.name].join(".")),
    ),
  );
  const collections = namesOf(model);
  return drafts.filter(({ report, place, at, on }) => {
    if (at === undefined || on === undefined) {
      return false;
    }
    const known = at === "change" ? fields : names;
    if (known.has(on)) {
      return false;
    }
    if (isOfPlugin.test(on) && !["app", "core", "sys", ...plugins, ...collections].includes(keyOf(on))) {
      return true;
    }
    if (at !== "change" && ofCore.has(on)) {
      const what = `is ${safeText(on)}, and no hook takes part in an action of the framework`;
      report.refuse(inside(place, "on", ["id", "on"]), what, "take the hook out");
      return false;
    }
    const { what, fix } = wrongOn(on, at === "change", {
      known,
      others: at === "change" ? names : fields,
      collections,
    });
    report.refuse(inside(place, "on", ["id", "on"]), what, fix);
    return false;
  });
}

export const namesOf = ({ collections, core }: Model) => [...collections, ...core].map(({ name }) => name);

/** The collection that `on` is about. At most one fits, because none of the app has the name of a plugin. */
export const collectionOf = (on: string, collections: readonly string[]) =>
  collections.find((name) => on.startsWith(`${name}.`));

interface Names {
  /** What such a hook can stand on: fields for a change hook, and otherwise actions. */
  readonly known: ReadonlySet<string>;
  readonly others: ReadonlySet<string>;
  readonly collections: readonly string[];
}

function wrongOn(on: string, isChange: boolean, { known, others, collections }: Names) {
  const [kind, other] = isChange ? ["field", "an action"] : ["action", "a field"];
  if (others.has(on)) {
    return {
      what: `is ${safeText(on)}, and that is ${other}`,
      fix: isChange
        ? 'write "before" or "inside" as "at", or name a field in "on"'
        : 'write "change" as "at", or name an action in "on"',
    };
  }
  const own = collections.includes(on) ? on : collectionOf(on, collections);
  const inOwn = own === undefined ? [] : [...known].filter((name) => name.startsWith(`${own}.`));
  const near = inOwn.length > 0 ? inOwn : [...known].filter((name) => splitName(name).own === splitName(on).own);
  const possible = [...new Set([...known].flatMap((name) => collectionOf(name, collections) ?? []))];
  return {
    what: `is ${safeText(on)}, and the app has no such ${kind}`,
    fix:
      near.length > 0
        ? oneOf(near)
        : possible.length > 0
          ? `${oneOf(possible)}. Then write a dot and ${isChange ? "a field" : "an action"} of it`
          : `there is no ${kind} yet, so define one first, or take the hook out`,
  };
}
