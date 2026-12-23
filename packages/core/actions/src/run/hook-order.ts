// Checks every hook at the start, and puts them in the order in which they run (RFC 23 rules 16 to 18 and 52).
import { type ActionProblem, type Actions, type HookDefinition, safeText } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import {
  type Author,
  checkAllowed,
  checkEffects,
  type Found,
  type HoldsSecret,
  inside,
  oneOf,
  toProblems,
  withoutSecret,
} from "../catalog/catalog.ts";
import { isOfCore } from "../core-actions.ts";
import { freeze } from "../freeze.ts";
import { type At, type Effects, type GivenHook, type HookDraft, keyOf, readHook } from "./read-hook.ts";

export interface HookProblem {
  readonly code: "action.invalid_hook";
  readonly message: string;
  readonly where: readonly string[];
  readonly fix: string;
}
export interface RestingHook {
  /** Or its place, if the ID contains a secret. */
  readonly id: string;
  /** Absent if it contains a secret. */
  readonly on?: string;
}

/** A hook without mistakes, as it was when it was checked. */
export interface Hook {
  readonly owner: string;
  readonly id: string;
  readonly on: string;
  readonly at: At;
  readonly optional: boolean;
  readonly writes: readonly string[];
  readonly calls: readonly string[];
  readonly emits: readonly string[];
  readonly runsAs?: string;
  readonly run: HookDefinition["run"];
}
export interface Hooks {
  /** In the order in which they run. `on` is an action, or a collection, a dot and a field. */
  of(at: At, on: string): readonly Hook[];
  /** Those on something of a plugin that is not enabled, by ID. They never run. */
  readonly resting: readonly RestingHook[];
  /** All others, each with the place where it was written. */
  readonly running: readonly { /** For a message. */ readonly id: string; readonly place: string }[];
}
export interface HookWorld {
  readonly model: Model;
  readonly actions: Actions;
  /** The keys of all enabled plugins. */
  readonly plugins: readonly string[];
  readonly hooks: readonly GivenHook[];
  /** No message shows a text that it finds. */
  readonly holdsSecret?: HoldsSecret;
}

/** A hook that takes its place in the order. */
type Placed = HookDraft & { readonly id: string; readonly at: At; readonly on: string };

/** Every hook in its order, or every mistake of all hooks. */
export function orderHooks(
  world: HookWorld,
): { readonly ok: true; readonly hooks: Hooks } | { readonly ok: false; readonly problems: readonly HookProblem[] } {
  const { holdsSecret = () => false } = world;
  const drafts = [...Map.groupBy(world.hooks, ({ owner }) => owner).values()].flatMap((own) =>
    own.map((given, index) => readHook(given, index, holdsSecret)),
  );
  const resting = checkOn(world, drafts);
  // One that rests may write what belongs to the plugin that is not there.
  checkHookEffects(
    world,
    drafts.filter((draft) => !resting.includes(draft)),
  );
  const named = drafts.filter((draft): draft is Placed => ![draft.id, draft.at, draft.on].includes(undefined));
  const found = checkTwice(drafts, holdsSecret);
  // Of an ID that stands twice, only the first counts here.
  const first = named.filter((draft) => named.find(({ id }) => id === draft.id) === draft);
  const ordered = new Map<string, readonly Placed[]>();
  for (const [key, group] of Map.groupBy(
    first.filter((draft) => !resting.includes(draft)),
    keyFor,
  )) {
    const { inOrder, circles } = order(group);
    ordered.set(key, inOrder);
    found.push(...circles.map(describeCircle));
  }
  const problems = toProblems([
    ...found,
    ...drafts.flatMap(({ report, given, place }) =>
      withoutSecret(report.found, { given: given.hook, place, holdsSecret }),
    ),
  ]);
  if (problems.length > 0) {
    return { ok: false, problems: problems.map(toHookProblem) };
  }
  const lists = new Map([...ordered].map(([key, group]) => [key, freeze(group.map(hookFrom))]));
  const running = drafts.filter((draft) => !resting.includes(draft));
  return {
    ok: true,
    hooks: Object.freeze<Hooks>({
      running: freeze(running.map(({ shown, place }) => ({ id: shown.id, place: place.head }))),
      of: (at, on) => lists.get(keyFor({ at, on })) ?? [],
      resting: freeze(resting.map(({ shown }) => shown).sort((a, b) => (a.id < b.id ? -1 : 1))),
    }),
  };
}

/**
 * For the start: every mistake of all hooks, or the hooks that rest. One that would have to run is refused for now, because
 * it can be there to refuse something.
 */
export function checkHooks(
  world: HookWorld,
):
  | { readonly ok: true; readonly resting: readonly RestingHook[] }
  | { readonly ok: false; readonly problems: readonly HookProblem[] } {
  const ordered = orderHooks(world);
  if (!ordered.ok) {
    return ordered;
  }
  const { running, resting } = ordered.hooks;
  return running.length === 0 ? { ok: true, resting } : { ok: false, problems: running.map(notYet) };
}

const notYet = ({ id, place }: Hooks["running"][number]): HookProblem => ({
  code: "action.invalid_hook",
  message: `${id} would have to run, and the framework cannot run a hook yet.`,
  where: [place],
  fix: "take the hook out until it can.",
});

const keyFor = ({ at, on }: Pick<Placed, "at" | "on">) => `${at} ${on}`;
const toHookProblem = ({ message, where, fix }: ActionProblem): HookProblem => ({
  ...{ code: "action.invalid_hook", message, where, fix },
});

/** Its key, its collection, and an action or a field. What belongs to the app has only one dot. */
const isOfPlugin = /^[a-z][a-z0-9-]*\.[^.]+\.[^.]/;

/** Rule 17: what `on` names has to be there. Gives the hooks on something of a plugin that is not enabled. */
function checkOn({ model, actions, plugins }: HookWorld, drafts: readonly HookDraft[]): HookDraft[] {
  const namesWhere = (core: boolean) =>
    new Set(actions.catalog.filter((action) => isOfCore(action) === core).map(({ name }) => name));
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
    const own = collectionOf(on, collections);
    const near = own === undefined ? [] : [...known].filter((name) => name.startsWith(`${own}.`));
    const what = `is ${safeText(on)}, and the app has no such ${at === "change" ? "field" : "action"}`;
    const fix = near.length > 0 ? oneOf(near) : "correct the name, or take the hook out";
    report.refuse(inside(place, "on", ["id", "on"]), what, fix);
    return false;
  });
}

const namesOf = ({ collections, core }: Model) => [...collections, ...core].map(({ name }) => name);

/** The collection that `on` is about. At most one fits, because none of the app has the name of a plugin. */
const collectionOf = (on: string, collections: readonly string[]) =>
  collections.find((name) => on.startsWith(`${name}.`));

/**
 * Rule 52: in the form of an action, so what is wrong there is wrong here. The collection in `on` decides
 * what it may touch (RFC 14 rule 24), also when it belongs to others.
 */
function checkHookEffects({ model, actions }: HookWorld, drafts: readonly HookDraft[]): void {
  const collections = namesOf(model);
  // No hook calls one of the framework, and none is named as what could be meant.
  const catalog = actions.catalog.filter((action) => !isOfCore(action));
  const nothing = { summary: "", input: new Map(), output: new Map(), risk: "low" } as const;
  const asActions = drafts.map(({ given, report, place, on = "", effects }, index) => {
    // The names of all actions come from the definitions of the authors. Once is enough.
    const author: Author = { ...given, definitions: index === 0 ? catalog : [] };
    const about = collectionOf(on, collections);
    return { author, report, place, ...(about === undefined ? {} : { about }), ...nothing, ...effects };
  });
  checkEffects(model, asActions, { calls: catalog.map(({ name }) => name) });
  checkAllowed(model, [], asActions, catalog);
}

/** One problem for each ID that several hooks have. */
function checkTwice(drafts: readonly HookDraft[], holdsSecret: HoldsSecret): Found[] {
  const byId = Map.groupBy(
    drafts.filter(({ id }) => id !== undefined),
    ({ id = "" }) => id,
  );
  return [...byId].flatMap(([id, same]) => {
    const [first, ...others] = same.map(({ place }) => inside(place, "id", ["id"]));
    if (first === undefined || others.length === 0) {
      return [];
    }
    const [message, fix] = holdsSecret(id)
      ? [
          "More than one hook has the same ID. It contains a secret, so it is not shown.",
          "give each hook an ID of its own, without the secret.",
        ]
      : [`id is ${id}, and more than one hook has it.`, "give each hook an ID of its own."];
    return [mistake(message, fix, [first, ...others])];
  });
}

/** The code is that of an action until the end, where each one becomes `action.invalid_hook`. */
const mistake = (message: string, fix: string, places: Found["places"]): Found => ({
  ...{ code: "action.invalid_definition", actions: [], message, fix, places },
});

/** Hooks that wait for each other, the first by ID ahead. */
type Circle = readonly [Placed, ...Placed[]];

/** Rule 18, for the hooks of one action or field and one place. Each circle is taken out, so that the next is found. */
function order(group: readonly Placed[]): { readonly inOrder: readonly Placed[]; readonly circles: readonly Circle[] } {
  const waitsFor = new Map(group.map(({ id, after }) => [id, new Set(after)]));
  for (const { id, before } of group) {
    for (const other of before) {
      waitsFor.get(other)?.add(id);
    }
  }
  let left = group.toSorted((a, b) => (a.id < b.id ? -1 : 1));
  const awaitedBy = ({ id }: Placed) => left.find((other) => waitsFor.get(id)?.has(other.id));
  const inOrder: Placed[] = [];
  const circles: Circle[] = [];
  for (let [first] = left; first !== undefined; [first] = left) {
    const next = left.find((draft) => awaitedBy(draft) === undefined);
    const taken: Circle = next === undefined ? circleFrom(first, awaitedBy) : [next];
    if (next === undefined) {
      circles.push(taken);
    } else {
      inOrder.push(next);
    }
    left = left.filter((draft) => !taken.includes(draft));
  }
  return { inOrder, circles };
}

/** Each hook that is left waits for another one that is left, so the way comes back to where it was. */
function circleFrom(first: Placed, awaitedBy: (draft: Placed) => Placed | undefined): Circle {
  const path: Placed[] = [];
  let at = first;
  while (!path.includes(at)) {
    path.push(at);
    at = awaitedBy(at) ?? at;
  }
  const circle = path.slice(path.indexOf(at));
  const start = circle.reduce((least, draft) => (draft.id < least.id ? draft : least), at);
  const from = circle.indexOf(start);
  return [start, ...circle.slice(from + 1), ...circle.slice(0, from)];
}

const whenOf: Readonly<Record<At, string>> = { before: "before", inside: "inside", change: "on a change of" };

function describeCircle(circle: Circle): Found {
  const [first, ...others] = circle;
  const names = [...circle, first].map(({ shown }) => shown.id).join(", ");
  const when = first.shown.on === undefined ? "" : `, ${whenOf[first.at]} ${safeText(first.shown.on)}`;
  const message = `These hooks wait for each other${when}: ${names}.`;
  const places: Found["places"] = [first.place, ...others.map(({ place }) => place)];
  return mistake(message, 'take one of these IDs out of "before" or "after".', places);
}

function hookFrom({ owner, id, on, at, good, effects }: Placed): Hook {
  const runsAs = good.get("runsAs");
  const textsOf = (name: keyof Effects) => effects[name].filter((entry) => entry !== undefined);
  return {
    ...{ owner, id, on, at, optional: good.get("optional") === true },
    ...{ writes: textsOf("writes"), calls: textsOf("calls"), emits: textsOf("emits") },
    ...(typeof runsAs === "string" ? { runsAs } : {}),
    run: good.get("run") as Hook["run"],
  };
}
