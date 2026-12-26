// The actions that an author defines in code (RFC 14 rules 1 to 8, 31, 33 to 35, 51 and 53).
import {
  type CatalogAction,
  type CatalogField,
  type Level,
  type Rounds,
  safeText,
  safeValue,
} from "@unpublished/contracts";
import type { Collection, Model } from "@unpublished/schema";
import { isPlain } from "../plain-object.ts";
import { isLevel, type RiskFunction } from "../risk.ts";
import { chooseAnother, fieldNameForm, isFieldName, isReserved, type ReadField, readFields } from "./fields.ts";
import { stateSettings } from "./from-schema.ts";
import { definitionPlace, inside, type Place } from "./place.ts";
import { entriesOf, type Form, markOf, Report, readList, readObject, readRoundsAt, roundsForm } from "./read-object.ts";

export interface Author {
  /** `app`, or the key of a plugin. */
  readonly owner: string;
  readonly package?: string;
  readonly definitions: readonly unknown[];
  /** Where each definition stands, such as "actions/reply.ts". A problem names that instead of the owner. */
  readonly places?: readonly string[];
  /** The name under which its file exports each definition. A problem names one that is no action. */
  readonly exports?: readonly string[];
  /** The collections that the app lets this plugin write. */
  readonly mayWrite?: readonly string[];
  /** A name in the app's `mayWrite` that is no plugin of the app, and is close to the one of this package. */
  readonly closeInMayWrite?: string;
}

/** What could be read of a definition. What has a mistake is absent or empty here, and the report names it. */
export interface Draft {
  readonly author: Author;
  /** Which of the definitions of the author it is. */
  readonly index: number;
  readonly report: Report;
  readonly place: Place;
  /** Absent if it has none that can be used (rule 4). */
  readonly name?: string;
  /** The collection that rule 24 goes by, if it is not the one in the name: a hook has it from its `on`. */
  readonly about?: string;
  readonly summary: string;
  readonly input: ReadonlyMap<string, ReadField>;
  readonly output: ReadonlyMap<string, ReadField>;
  readonly risk: Level | RiskFunction;
  /** As in the definition. An entry with a mistake is undefined, so that each other one keeps its place. */
  readonly writes: readonly (string | undefined)[];
  readonly calls: readonly (string | undefined)[];
  readonly emits: readonly (string | undefined)[];
  /** The jobs that it may enqueue. A hook cannot enqueue any yet. */
  readonly later?: readonly (string | undefined)[];
  readonly rounds?: Rounds;
  readonly runsAs?: string;
}

const text = { expected: "a text", fits: (value: unknown): value is string => typeof value === "string" };
const list: Form = { expected: "a list of texts", fits: Array.isArray };
const fields: Form = { expected: "an object with fields", isNeeded: true, fits: isPlain };

/** In the order in which problems are named (rule 28). */
const entries = {
  name: {
    expected: `a collection, a dot and a verb, such as "ticket.reply". A verb is ${fieldNameForm}`,
    isNeeded: true,
    fits: isActionName,
    explain: (value) =>
      typeof value === "string" && value.includes(".") && isReserved(splitName(value).own)
        ? { what: "has a reserved name behind its last dot", fix: chooseAnother }
        : undefined,
  },
  summary: {
    expected: "a text with at least one character that is not a space",
    isNeeded: true,
    fits: (value) => typeof value === "string" && value.trim() !== "",
  },
  input: fields,
  output: fields,
  risk: {
    expected: '"low", "risky", "forbidden", or a function that gives one of these',
    isNeeded: true,
    fits: (value) => typeof value === "function" || isLevel(value),
  },
  run: { expected: "a function", isNeeded: true, fits: (value) => typeof value === "function" },
  writes: list,
  calls: list,
  emits: list,
  later: list,
  rounds: roundsForm,
  runsAs: { expected: "the name of a role", fits: text.fits },
  kind: markOf("action"),
} satisfies Record<string, Form>;

/** The place says only which definition it is, so the message says what was written, and in which export. */
const nameForm = (exported: string | undefined): Form => ({
  ...entries.name,
  explain: (value) => {
    const from = exported === undefined ? "" : ` of the export ${safeText(exported)}`;
    return (
      entries.name.explain(value) ??
      (typeof value === "string"
        ? {
            what: `${from.trimStart()}${from === "" ? "" : " "}is ${safeValue(value)}, and no action can have that name`,
            fix: `write ${entries.name.expected}`,
          }
        : undefined)
    );
  },
});

/** The place of an entry such as "writes". */
export const entryPlace = ({ place }: Pick<Draft, "place">, name: keyof typeof entries): Place =>
  inside(place, name, Object.keys(entries));

/** The collection before the last dot, and the verb or field behind it. */
export function splitName(name: string): { readonly collection: string; readonly own: string } {
  const dot = name.lastIndexOf(".");
  return { collection: name.slice(0, Math.max(dot, 0)), own: name.slice(dot + 1) };
}

function isActionName(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  const { collection, own } = splitName(value);
  return collection !== "" && isFieldName(own);
}

export function readDefinition(author: Author, index: number): Draft {
  try {
    return read(author, index, author.definitions[index]);
  } catch {
    // Only a proxy throws here. It is no definition, wherever in it that happened.
    return read(author, index, undefined);
  }
}

function read(author: Author, index: number, definition: unknown): Draft {
  const own = entriesOf(definition);
  const given = own?.get("name");
  const name = isActionName(given) ? given : undefined;
  const report = new Report(name === undefined ? [] : [name]);
  const place = definitionPlace(author, index, name);
  const at = (entry: keyof typeof entries) => entryPlace({ place }, entry);
  let good: ReadonlyMap<string, unknown> = new Map();
  if (isPlain(given)) {
    // `defineAction({ ... })`: every other entry stands in the place of the name.
    const inner = entriesOf(given)?.get("name");
    const shown = safeValue(isActionName(inner) ? inner : "ticket.reply");
    report.refuse(at("name"), "is missing", `write it first, before the object: defineAction(${shown}, { ... })`);
  } else if (given === undefined && own?.has("on") === true && own.has("at")) {
    report.refuse(place, "has the form of a hook", "write it with defineHook");
  } else if (isPlain(definition)) {
    good = readObject(report, place, definition, { ...entries, name: nameForm(author.exports?.[index]) });
  } else {
    const exported = author.exports?.[index];
    if (exported === undefined) {
      report.refuse(place, "has a wrong form", "write what defineAction gives");
    } else {
      report.found.push({
        ...{ code: "action.invalid_definition", actions: [], places: [place] },
        message: `The export ${safeText(exported)} is no action.`,
        fix: "write what defineAction gives.",
      });
    }
  }
  const textsIn = (entry: "writes" | "calls" | "emits" | "later") =>
    readList(report, at(entry), (good.get(entry) ?? []) as readonly unknown[], text);
  const fieldsIn = (side: "input" | "output") => readFields(report, side, at(side), good.get(side) ?? {});
  const runsAs = good.get("runsAs");
  return {
    ...{ author, index, report, place },
    ...(name === undefined ? {} : { name }),
    summary: `${good.get("summary") ?? ""}`,
    input: fieldsIn("input"),
    output: fieldsIn("output"),
    risk: (good.get("risk") ?? "forbidden") as Draft["risk"],
    writes: textsIn("writes"),
    calls: textsIn("calls"),
    emits: textsIn("emits"),
    later: textsIn("later"),
    rounds: readRoundsAt(report, at("rounds"), good.get("rounds")),
    ...(typeof runsAs === "string" ? { runsAs } : {}),
  };
}

/** The entry in the catalog of a definition without mistakes. */
export function actionFromCode(name: string, draft: Draft, model: Model): CatalogAction {
  const collections = new Map(model.collections.map((collection) => [collection.name, collection]));
  const own = collections.get(splitName(name).collection);
  const isGlobal = own?.scope === "global";
  const [target] = [...draft.input].find(([, { field }]) => field.settings.target === true) ?? [];
  const writes = sorted(draft.writes);
  const calls = sorted(draft.calls);
  const later = sorted(draft.later ?? []);
  const risk = typeof draft.risk === "function" ? "by input" : draft.risk;
  return {
    ...{ name, owner: draft.author.owner, source: "code", version: 1, summary: draft.summary },
    input: catalogFields(draft.input, collections),
    output: catalogFields(draft.output, collections),
    ...(target === undefined ? {} : { target }),
    takesVersion:
      target !== undefined && own?.mode === "normal" && writes.some((entry) => isIn(entry, own, collections)),
    systemWorkspaceOnly: isGlobal,
    ...(draft.runsAs === undefined ? {} : { runsAs: draft.runsAs }),
    writes,
    ...effectsOf(writes, collections),
    calls,
    emits: sorted(draft.emits),
    ...(later.length === 0 ? {} : { later }),
    rounds: draft.rounds ?? {},
    permissions: [name, ...calls.filter((call) => call !== name)],
    risk: isGlobal && risk === "low" ? "risky" : risk,
  };
}

type Collections = ReadonlyMap<string, Collection>;

const catalogFields = (read: Draft["input"], collections: Collections) =>
  Object.fromEntries([...read].map(([name, { field }]) => [name, withStates(field, collections)]));

/** The author names the state field only. Its states come from the model. */
function withStates(field: CatalogField, collections: Collections): CatalogField {
  if (field.type !== "state") {
    return field;
  }
  const { collection: name, own } = splitName(`${field.settings["field"]}`);
  const collection = collections.get(name);
  const state = collection?.fields.find((entry) => entry.type === "state" && entry.name === own);
  return collection === undefined || state?.type !== "state"
    ? field
    : { ...field, settings: stateSettings(collection, state) };
}

/** Each text once. */
const sorted = (texts: readonly (string | undefined)[]) =>
  [...new Set(texts)].filter((entry) => entry !== undefined).sort();

/** Whether this entry of `writes` is the collection or one of its fields. A collection with this name wins (rule 22). */
const isIn = (entry: string, { name }: Collection, collections: Collections) =>
  entry === name || (!collections.has(entry) && splitName(entry).collection === name);

/** What writing these means (rule 31). It never includes restoring (rule 68). */
function effectsOf(writes: readonly string[], collections: Collections) {
  const whole = writes.filter((entry) => collections.has(entry));
  const changeable = whole.filter((entry) => collections.get(entry)?.mode === "normal");
  const parts = writes.filter((entry) => !collections.has(entry));
  return { creates: whole, changes: sorted([...changeable, ...parts]), deletes: changeable, restores: [] };
}
