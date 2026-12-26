// What an author wrote as a hook, and each wrong form in it (RFC 23 rules 3, 16, 17 and 52).
import { type HookDefinition, type Rounds, safeText, safeValue } from "@unpublished/contracts";
import {
  entriesOf,
  type Form,
  type Forms,
  type HoldsSecret,
  inside,
  markOf,
  nothing,
  type Place,
  Report,
  readList,
  readObject,
  readRoundsAt,
  roundsForm,
} from "../catalog/catalog.ts";
import { isPlain } from "../plain-object.ts";

export interface GivenHook {
  /** `app`, or the key of a plugin. */
  readonly owner: string;
  readonly package?: string;
  /** Where it stands, such as "hooks/legal.ts". A problem names that instead of the owner. */
  readonly place?: string;
  /** The collections of others that the app lets this plugin write. Without it, none. */
  readonly mayWrite?: readonly string[];
  readonly hook: unknown;
}
export type At = HookDefinition["at"];
/** What could be read of a hook. What has a mistake is absent or empty here, and the report names it. */
export interface HookDraft {
  readonly owner: string;
  readonly given: GivenHook;
  readonly report: Report;
  readonly place: Place;
  /** For a message. The place stands for an ID that contains a secret, and such an `on` is absent. */
  readonly shown: { readonly id: string; readonly on?: string };
  readonly id?: string;
  readonly at?: At;
  readonly on?: string;
  readonly good: ReadonlyMap<string, unknown>;
  readonly before: readonly string[];
  readonly after: readonly string[];
  /** An entry with a mistake is undefined, so that each other one keeps its place. */
  readonly effects: Effects;
  readonly rounds: Rounds;
}
export type Effects = Readonly<Record<"writes" | "calls" | "emits", readonly (string | undefined)[]>>;
const idForm = /^[a-z][a-z0-9-]*\.[a-z0-9-]+$/;
const isId = (value: unknown): value is string => typeof value === "string" && idForm.test(value);
/** The key ahead of the first dot, or nothing. */
export const keyOf = (name: string) => name.slice(0, Math.max(name.indexOf("."), 0));

const text = { expected: "a text", fits: (value: unknown): value is string => typeof value === "string" };
const hookId = { expected: "the ID of a hook", fits: isId };
const texts: Form = { expected: "a list of texts", fits: Array.isArray };
const ids: Form = { expected: 'a list of IDs of hooks, such as ["csat.ask"]', fits: Array.isArray };
const never = (what: string, fix: string): Form => ({
  expected: nothing,
  fits: () => false,
  explain: () => ({ what, fix }),
});
const role: Form = {
  expected: "the name of a role of the app",
  fits: (value) => typeof value === "string" && value !== "" && !value.includes("."),
};

const kinds: readonly At[] = ["before", "inside", "change"];
const whenForm: Form = {
  expected: '"before", "inside" or "change"',
  isNeeded: true,
  fits: (value) => isKind(value),
  explain: (value) =>
    value === "after"
      ? {
          what: 'is "after", and no hook runs then',
          fix: 'write "before", "inside" or "change". What runs after an action is a subscription, and no hook',
        }
      : undefined,
};
const isKind = (value: unknown): value is At => kinds.some((kind) => kind === value);

/** What a hook of this owner at this place may have, in the order in which problems are named. */
function formsOf(owner: string, at: At | undefined): Forms {
  const effects = (form: Form) => ({ writes: form, calls: form, emits: form });
  const onlyReads = never("cannot stand in a before hook", "take it out, because such a hook only reads");
  const ofAction = never(
    "cannot stand in an inside hook of the app",
    "take it out, and write it in the definition of the action",
  );
  const ofPlugin = never("cannot stand in a hook of a plugin", "take it out: the hook has the role of its plugin");
  const ofItsAction = (kind: string) =>
    never(`cannot stand in ${kind} hook`, "take it out: the hook has the rights of the action that it stands on");
  const more: Record<At, Forms> = {
    before: {
      optional: { expected: "true or false", fits: (value) => typeof value === "boolean" },
      ...effects(onlyReads),
      runsAs: owner === "app" ? ofItsAction("a before") : ofPlugin,
    },
    inside: {
      ...effects(owner === "app" ? ofAction : texts),
      runsAs: owner === "app" ? ofItsAction("an inside") : ofPlugin,
    },
    change: { ...effects(texts), runsAs: owner === "app" ? role : ofPlugin },
  };
  const idOfOwner =
    `${safeText(owner)}, a dot and a word of lowercase letters, digits and hyphens, ` +
    `such as ${safeValue(`${owner}.guard`)}`;
  return {
    id: {
      expected: idOfOwner,
      isNeeded: true,
      fits: (value) => isId(value) && keyOf(value) === owner,
      // Of anything else than a text, a getter could run.
      explain: (value) =>
        typeof value === "string"
          ? { what: `is ${safeValue(value)}, and this hook cannot have that ID`, fix: `write ${idOfOwner}` }
          : undefined,
    },
    on: {
      expected: at === "change" ? "a collection, a dot and a field" : "the name of an action",
      isNeeded: true,
      fits: text.fits,
      explain: (value) =>
        Array.isArray(value)
          ? { what: "is a list", fix: `write one name, and a hook for each ${at === "change" ? "field" : "action"}` }
          : undefined,
    },
    at: whenForm,
    before: ids,
    after: ids,
    rounds: roundsForm,
    // Without a usable `at`, nobody knows which of these belong there. The hook gets its problem for `at`.
    ...(at === undefined ? { optional: anything, ...effects(anything), runsAs: anything } : more[at]),
    run: { expected: "a function", isNeeded: true, fits: (value) => typeof value === "function" },
    kind: markOf("hook"),
  };
}
const anything: Form = { expected: "anything", fits: () => true };

const isAction = (entries: ReadonlyMap<string, unknown> | undefined) =>
  entries?.has("name") === true && !["id", "on", "at"].some((name) => entries.has(name));

export function readHook(given: GivenHook, index: number, holdsSecret: HoldsSecret): HookDraft {
  try {
    return read(given, index, holdsSecret);
  } catch {
    // Only a proxy throws here. It is no hook, wherever in it that happened.
    return read({ ...given, hook: undefined }, index, holdsSecret);
  }
}

function read(source: GivenHook, index: number, holdsSecret: HoldsSecret): HookDraft {
  const { owner, package: from, place: file, hook } = source;
  const entries = entriesOf(hook);
  const given = entries?.get("id");
  const id = isId(given) && keyOf(given) === owner ? given : undefined;
  const isShown = id !== undefined && !holdsSecret(id);
  const at = entries?.get("at");
  const known = isKind(at) ? at : undefined;
  const forms = formsOf(owner, known);
  const ofPackage = from === undefined || from === owner ? "" : ` (${safeText(from)})`;
  const head = `${file === undefined ? `${safeText(owner)}${ofPackage}` : safeText(file)}: ${isShown ? id : `hooks[${index}]`}`;
  const place: Place = { head, path: "", order: [owner, index] };
  const report = new Report([], "The hook");
  let good: ReadonlyMap<string, unknown> = new Map();
  const hasOnlyId = [...(entries?.keys() ?? [])].every((name) => name === "id" || name === "kind");
  if (hasOnlyId && isPlain(given)) {
    // `defineHook({ ... })`: every other entry stands in the place of the ID.
    const inner = entriesOf(given)?.get("id");
    const example = safeValue(isId(inner) && keyOf(inner) === owner ? inner : `${owner}.guard`);
    const fix = `write it first, before the object: defineHook(${example}, { ... })`;
    report.refuse(inside(place, "id", Object.keys(forms)), "is missing", fix);
  } else if (isAction(entries)) {
    report.refuse(place, "has the form of an action", "write it with defineAction");
  } else if (isPlain(hook)) {
    good = readObject(report, place, hook, forms);
  } else {
    report.refuse(
      place,
      "has a wrong form",
      `write what defineHook gives, and ${file === undefined ? 'put each hook into "contributes"' : "export each hook"} by itself`,
    );
  }
  const listIn = (name: string, form: typeof text) =>
    readList(report, inside(place, name, Object.keys(forms)), (good.get(name) ?? []) as readonly unknown[], form);
  const idsIn = (name: string) => listIn(name, hookId).filter((entry) => entry !== undefined);
  // Without a usable `at`, nobody knows whether they are lists at all.
  const textsIn = (name: string) => (known === undefined ? [] : listIn(name, text));
  const on = good.get("on");
  return {
    shown: { id: isShown ? id : head, ...(typeof on === "string" && !holdsSecret(on) ? { on } : {}) },
    ...{ owner, given: source, report, place, good, before: idsIn("before"), after: idsIn("after") },
    effects: { writes: textsIn("writes"), calls: textsIn("calls"), emits: textsIn("emits") },
    rounds: readRoundsAt(report, inside(place, "rounds", Object.keys(forms)), good.get("rounds")),
    ...(id === undefined ? {} : { id }),
    ...(known === undefined ? {} : { at: known }),
    ...(typeof on === "string" ? { on } : {}),
  };
}
