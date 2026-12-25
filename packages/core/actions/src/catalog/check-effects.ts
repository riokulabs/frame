// Whether an action may write, call and emit what it says, and enqueue the jobs that it names. All of it is checked at the
// start, so that a wrong name is no surprise while a request runs.
import { type ActionCodeName, safeText, safeValue } from "@unpublished/contracts";
import type { Collection, CoreCollection, Model } from "@unpublished/schema";
import { oneOf } from "./check-names.ts";
import { isFieldName } from "./fields.ts";
import { type Draft as ActionDraft, entryPlace, splitName } from "./from-code.ts";
import { actionsFromSchema } from "./from-schema.ts";
import { entryAt } from "./place.ts";
import { entriesOf } from "./read-object.ts";

type Named = Collection | CoreCollection;
type Collections = ReadonlyMap<string, Named>;

/** What is wrong with an entry: the end of the sentence that names it, and what to do. */
interface Mistake {
  readonly code: ActionCodeName;
  readonly what: string;
  readonly fix: string;
}

const takeOut = "take it out";
const ownEvent = "use a collection of your own and a word of your own";
/** The fields of a record that no schema file defines. */
const ofEveryRecord = [
  ...["id", "version", "createdAt", "createdBy", "updatedAt", "updatedBy"],
  ...["workspaceId", "editVersion"],
];
const eventsOfFramework = ["created", "updated", "deleted", "restored"];

/** Of an action, or of a hook. */
type Draft = Omit<ActionDraft, "index">;

interface Meant {
  /** A name with a secret is not among those that could be meant. */
  readonly holdsSecret?: (text: string) => boolean;
  /** The actions that could be meant. Without them, those of the framework and the drafts. */
  readonly calls?: readonly string[];
  /** Whose each job is. */
  readonly jobs?: ReadonlyMap<string, string>;
}

/** Adds what is wrong to the report of each draft. */
export function checkEffects(
  model: Model,
  drafts: readonly Draft[],
  { holdsSecret, calls, jobs = new Map() }: Meant = {},
): void {
  const collections: Collections = new Map([...model.collections, ...model.core].map((entry) => [entry.name, entry]));
  const actions = new Set([...actionsFromSchema(model).map(({ name }) => name), ...namesIn(drafts)]);
  const usable = new Set(
    (
      calls ?? [
        ...actionsFromSchema(model).map(({ name }) => name),
        ...drafts.flatMap((draft) => (ownCollection(draft, collections) === undefined ? [] : [draft.name ?? ""])),
      ]
    ).filter((name) => !holdsSecret?.(name)),
  );
  for (const draft of drafts) {
    const own = ownCollection(draft, collections);
    const check = (
      entry: "writes" | "calls" | "emits" | "later",
      verb: string,
      mistakeIn: (text: string) => Mistake | undefined,
    ) => {
      for (const [index, text] of (draft[entry] ?? []).entries()) {
        const mistake = text === undefined ? undefined : mistakeIn(text);
        if (text !== undefined && mistake !== undefined) {
          const subject = draft.name === undefined ? draft.report.subject : safeText(draft.name);
          draft.report.found.push({
            code: mistake.code,
            actions: draft.name === undefined ? [] : [draft.name],
            message: `${subject} says that it ${verb} ${safeText(text)}, ${mistake.what}.`,
            fix: `${mistake.fix}.`,
            places: [entryAt(entryPlace(draft, entry), index)],
          });
        }
      }
    };
    check("writes", "writes", (text) => {
      const mistake = mistakeInWrite(text, collections, own);
      return mistake?.code === "action.unknown_write"
        ? { ...mistake, fix: oneOf(writable(text, draft, collections, own), noneToWrite) }
        : mistake;
    });
    check("calls", "calls", (text) => {
      const mistake = mistakeInCall(text, actions, collections, own);
      return mistake?.code === "action.unknown_call"
        ? { ...mistake, fix: oneOf(callable(draft, usable, collections, own), noneToCall) }
        : mistake;
    });
    check("emits", "emits", (text) => mistakeInEvent(text, draft.author.owner, collections, own));
    check("later", "enqueues", (text) => mistakeInJob(text, draft.author.owner, jobs, holdsSecret));
    checkIds(draft, collections, own);
  }
}

function mistakeInJob(
  text: string,
  author: string,
  jobs: ReadonlyMap<string, string>,
  holdsSecret: Meant["holdsSecret"],
): Mistake | undefined {
  const owner = jobs.get(text);
  const own = [...jobs].filter(([name, whose]) => whose === author && !holdsSecret?.(name)).map(([name]) => name);
  const fix = oneOf(own, "there is no job that it may enqueue, so define one first");
  if (owner === undefined) {
    return { code: "job.unknown", what: "and no job has this name", fix };
  }
  const what = `a job of ${safeText(owner)}, and only the code of ${safeText(owner)} may enqueue that`;
  return owner === author ? undefined : { code: "action.write_not_allowed", what, fix };
}

const noneToWrite = "there is no collection that it may write, so define one first";
const noneToCall = "there is no other action that it may call, so define it first";

/** What the author could have meant: the fields of the collection in `text`, or else every collection. */
function writable(text: string, { author }: Draft, collections: Collections, own: Named | undefined): string[] {
  const allowed = [...collections.values()].filter(
    (collection) =>
      collection.owner !== "core" &&
      (author.owner === "app" || collection.owner === author.owner || author.mayWrite?.includes(collection.name)) ===
        true &&
      crosses(own, collection) === undefined,
  );
  const meant = allowed.find(({ name }) => name === splitName(text).collection);
  if (meant === undefined) {
    return allowed.map(({ name }) => name);
  }
  const fields = meant.mode === "append-only" ? [] : meant.fields;
  const changeable = fields.filter(({ type }) => type !== "state" && type !== "number");
  return [meant.name, ...changeable.map(({ name }) => `${meant.name}.${name}`)];
}

const callable = (
  { name: caller }: Draft,
  usable: ReadonlySet<string>,
  collections: Collections,
  own: Named | undefined,
): string[] =>
  [...usable].filter(
    (name) => name !== caller && crosses(own, collections.get(splitName(name).collection)) === undefined,
  );

/** Also a name that cannot be used: whoever calls it has made no mistake (rule 19). */
function namesIn(drafts: readonly Draft[]): string[] {
  return [...new Set(drafts.map(({ author }) => author))]
    .flatMap(({ definitions }) => definitions)
    .map(nameIn)
    .filter((name) => typeof name === "string");
}

/** Nothing in a proxy that throws. Such a definition has its problem already. */
function nameIn(definition: unknown): unknown {
  try {
    return entriesOf(definition)?.get("name");
  } catch {
    return undefined;
  }
}

/** Nothing if the name of the action cannot be used, or belongs to another author: then rule 24 is not checked (rule 18). */
function ownCollection({ name, about, author }: Draft, collections: Collections): Named | undefined {
  if (about !== undefined) {
    return collections.get(about);
  }
  const found = name === undefined ? undefined : collections.get(splitName(name).collection);
  return found?.owner === author.owner ? found : undefined;
}

/** Rule 24. */
function crosses(own: Named | undefined, other: Named | undefined): string | undefined {
  if (own === undefined || other === undefined || own.scope === other.scope) {
    return undefined;
  }
  const [isGlobal, isOfWorkspace] = ["is global", "belongs to a workspace"];
  return other.scope === "global"
    ? `which ${isGlobal}, but ${safeText(own.name)} ${isOfWorkspace}`
    : `which ${isOfWorkspace}, but ${safeText(own.name)} ${isGlobal}`;
}

/** Rules 22 and 23. */
function mistakeInWrite(text: string, collections: Collections, own: Named | undefined): Mistake | undefined {
  const whole = collections.get(text);
  const { collection: name, own: fieldName } = splitName(text);
  const collection = whole ?? collections.get(name);
  const forbidden = (what: string, fix = takeOut): Mistake => ({ code: "action.forbidden_write", what, fix });
  // The actions of the core are part of the framework and are not checked here, so whoever asks is somebody else.
  if (collection?.owner === "core") {
    return forbidden("which only the framework writes");
  }
  if (collection !== undefined && whole === undefined) {
    if (ofEveryRecord.includes(fieldName)) {
      return forbidden("a field of every record, which only the framework writes");
    }
    const field = collection.fields.find((entry) => entry.name === fieldName);
    if (field === undefined) {
      return unknownWrite;
    }
    if (field.type === "state") {
      return forbidden("a state, which only a transition changes", "call its transition");
    }
    if (field.type === "number") {
      return forbidden("a number, which only the framework gives");
    }
    if (collection.mode === "append-only") {
      return forbidden(`but a record of ${safeText(name)} never changes`);
    }
  }
  const crossing = crosses(own, collection);
  if (crossing !== undefined) {
    return forbidden(crossing);
  }
  return collection === undefined ? unknownWrite : undefined;
}
const unknownWrite: Mistake = {
  code: "action.unknown_write",
  what: "which does not exist",
  fix: "write the name of a collection or of one of its fields",
};

function mistakeInCall(
  text: string,
  actions: ReadonlySet<string>,
  collections: Collections,
  own: Named | undefined,
): Mistake | undefined {
  if (!actions.has(text)) {
    return { code: "action.unknown_call", what: "which does not exist", fix: "correct the name, or define it" };
  }
  const crossing = crosses(own, collections.get(splitName(text).collection));
  return crossing === undefined ? undefined : { code: "action.forbidden_call", what: crossing, fix: takeOut };
}

/** Rule 25. */
function mistakeInEvent(
  text: string,
  author: string,
  collections: Collections,
  own: Named | undefined,
): Mistake | undefined {
  const { collection: name, own: event } = splitName(text);
  const collection = collections.get(name);
  const wrong = (what: string): Mistake => ({ code: "action.invalid_event", what, fix: ownEvent });
  if (collection?.owner !== author || !isFieldName(event)) {
    const whose = author === "app" ? "this app" : safeText(author);
    const example =
      own === undefined ? "" : `, such as ${safeValue(`${own.name}.${isFieldName(event) ? event : "done"}`)}`;
    return {
      ...{ code: "action.invalid_event", what: `and an event of ${whose} has another form` },
      fix: `write a collection of ${whose}, a dot and a word of your own${example}`,
    };
  }
  if (eventsOfFramework.includes(event)) {
    return wrong("which only the framework emits");
  }
  const crossing = crosses(own, collection);
  return crossing === undefined ? undefined : wrong(crossing);
}

/** A global action neither takes nor returns the ID of a record in a workspace. The reverse is allowed (rule 24). */
function checkIds({ input, output, report }: Draft, collections: Collections, own: Named | undefined): void {
  if (own?.scope !== "global") {
    return;
  }
  for (const { place, field } of [...input.values(), ...output.values()]) {
    const collection = field.type === "id" ? collections.get(`${field.settings.collection}`) : undefined;
    if (collection?.scope === "workspace") {
      const what = `is the ID of a record that belongs to a workspace, but ${safeText(own.name)} is global`;
      report.refuse(place, what, takeOut);
    }
  }
}
