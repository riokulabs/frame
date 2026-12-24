// Whether the names in definitions are free, known, and those of their author (RFC 14 rules 4, 9, 11, 18, 20 and 21).
import { type ActionCodeName, safeText } from "@unpublished/contracts";
import type { Collection, CoreCollection, Model } from "@unpublished/schema";
import { chooseAnother } from "./fields.ts";
import { type Draft, entryPlace, splitName } from "./from-code.ts";
import { actionsFromSchema } from "./from-schema.ts";
import { inside, isWord, type Place } from "./place.ts";

type Collections = ReadonlyMap<string, Collection | CoreCollection>;

const rights = ["create", "read", "update", "delete", "restore"];
const mostNames = 20;

/** Adds what is wrong to the report of each draft. */
export function checkNames(model: Model, drafts: readonly Draft[]): void {
  const collections = collectionsOf(model);
  for (const draft of drafts) {
    if (hasOwnCollection(draft, collections)) {
      checkTarget(draft, collections);
    }
    checkFields(draft, model);
    checkRole(draft, entryPlace(draft, "runsAs"));
  }
  checkSources(new Set(actionsFromSchema(model).map(({ name }) => name)), drafts);
}

const collectionsOf = (model: Model): Collections =>
  new Map([...model.collections, ...model.core].map((entry) => [entry.name, entry]));

/** A collection or a role without a dot belongs to the app, one with a dot to the plugin before it. */
const ownerOf = (name: string) => (name.includes(".") ? name.slice(0, name.indexOf(".")) : "app");
const belongs = (name: string, { author }: Pick<Draft, "author">) =>
  `belongs to ${safeText(ownerOf(name))} and not to ${safeText(author.owner)}`;

/** Says so if the name of the action begins with a collection of others, or with none. */
function hasOwnCollection(draft: Draft, collections: Collections): boolean {
  if (draft.name === undefined) {
    return false;
  }
  const { collection } = splitName(draft.name);
  const refuse = (what: string, fix: string, code: ActionCodeName) =>
    draft.report.refuse(entryPlace(draft, "name"), `begins with ${safeText(collection)}, ${what}`, fix, code);
  const { owner } = draft.author;
  if (owner === "core") {
    refuse("and only the framework itself has actions of core", "give the plugin another key", "action.wrong_owner");
    return false;
  }
  const own = [...collections.keys()].filter((name) => ownerOf(name) === owner).toSorted();
  if (owner !== "app" && collection === owner) {
    const { own: verb } = splitName(draft.name);
    const fix =
      own[0] === undefined
        ? "give the plugin a collection, and begin the name with that"
        : `begin it with a collection of the plugin, such as ${safeText(`${own[0]}.${verb}`)}`;
    refuse("which is the key of the plugin and no collection", fix, "action.wrong_owner");
    return false;
  }
  if (ownerOf(collection) !== owner) {
    refuse(`which ${belongs(collection, draft)}`, "use a collection of your own", "action.wrong_owner");
    return false;
  }
  if (!collections.has(collection)) {
    refuse("and no collection has this name", oneOf(own), "action.unknown_collection");
    return false;
  }
  return true;
}

/** At most one, in the collection of the action (rule 9). */
function checkTarget({ name = "", input, report }: Draft, collections: Collections): void {
  const own = splitName(name).collection;
  const [first, ...others] = [...input.values()].filter(({ field }) => field.settings.target === true);
  for (const { place } of others) {
    report.refuse(inside(place, "target", idSettings), "marks a second target", "keep one of them");
  }
  const collection = first?.field.settings.collection;
  if (first !== undefined && typeof collection === "string" && collection !== own && collections.has(collection)) {
    const what = `names ${safeText(collection)}, but the action belongs to ${safeText(own)}`;
    report.refuse(collectionPlace(first.place), what, `write ${safeText(own)}, or take target out`);
  }
}

const idSettings = ["collection", "target", "asRole"];
const collectionPlace = (place: Place) => inside(place, "collection", idSettings);

/** The collections of IDs, and the state fields of an output (rule 8). */
export function checkFields({ input, output, report }: Pick<Draft, "input" | "output" | "report">, model: Model): void {
  const collections = collectionsOf(model);
  const known = oneOf([...collections.keys()]);
  for (const { place, field } of [...input.values(), ...output.values()]) {
    const { collection, field: stateField } = field.settings;
    if (field.type === "id" && typeof collection === "string" && !collections.has(collection)) {
      const what = `names ${safeText(collection)}, and no collection has this name`;
      report.refuse(collectionPlace(place), what, known, "action.unknown_collection");
    }
    if (field.type === "state" && typeof stateField === "string") {
      const at = inside(place, "field", ["field"]);
      const { collection: name, own } = splitName(stateField);
      const found = collections.get(name);
      if (found === undefined) {
        const what = `names ${safeText(stateField)}, and no collection has the name ${safeText(name)}`;
        report.refuse(at, what, known, "action.unknown_collection");
      } else if (!("fields" in found && found.fields.some((entry) => entry.name === own && entry.type === "state"))) {
        const fix = 'write a collection, a dot and a state field, such as "ticket.status"';
        report.refuse(at, `names ${safeText(stateField)}, which is no state field`, fix);
      }
    }
  }
}

/** `asRole` needs a role to look a record up with, and nobody may use a role of somebody else. `at` is where `runsAs` stands. */
export function checkRole(draft: Pick<Draft, "author" | "input" | "report" | "runsAs">, at: Place): void {
  const { runsAs, author, report, input } = draft;
  if (runsAs === undefined) {
    for (const { place } of [...input.values()].filter(({ field }) => field.settings.asRole === true)) {
      const what = "looks up the record with the role of the action, which has no role of its own";
      report.refuse(inside(place, "asRole", idSettings), what, "take asRole out, or write runsAs");
    }
    return;
  }
  const dot = runsAs.indexOf(".");
  if (runsAs === "" || dot === 0 || (dot > 0 && !isWord(runsAs.slice(dot + 1)))) {
    report.refuse(at, "has a wrong form", "write the name of a role. That of a plugin is its key, a dot and a word");
  } else if (ownerOf(runsAs) !== author.owner) {
    const what = `names ${safeText(runsAs)}, a role that ${belongs(runsAs, draft)}`;
    report.refuse(at, what, "use a role of your own", "action.wrong_owner");
  }
}

/** A definition with a wrong owner is no source, so all of one name have the same author (rules 20 and 21). */
function checkSources(ofModel: ReadonlySet<string>, drafts: readonly Draft[]): void {
  const own = drafts.filter(
    ({ name, author }) => name !== undefined && ownerOf(splitName(name).collection) === author.owner,
  );
  for (const [name = "", sources] of Map.groupBy(own, (draft) => draft.name)) {
    const { collection, own: verb } = splitName(name);
    if (!ofModel.has(name) && rights.includes(verb)) {
      for (const draft of sources) {
        const what = `ends in ${verb}, which is the name of a right in every collection`;
        draft.report.refuse(entryPlace(draft, "name"), what, chooseAnother, "action.reserved_name");
      }
    }
    const [first, ...others] = sources.map((draft) => entryPlace(draft, "name"));
    const schema: Place[] = ofModel.has(name)
      ? [{ head: `${safeText(collection)} (schema)`, path: "", order: [] }]
      : [];
    if (first !== undefined && others.length + schema.length > 0) {
      sources[0]?.report.found.push({
        ...{ code: "action.duplicate_name", actions: [name] },
        message: `name is ${safeText(name)}, and this action exists more than once.`,
        fix: "give the action another verb.",
        places: [first, ...others, ...schema],
      });
    }
  }
}

/** What to do when nothing has a name. `none` says it if there is nothing to choose from. */
export function oneOf(names: readonly string[], none = "define this collection first"): string {
  if (names.length === 0) {
    return none;
  }
  const more = names.length > mostNames ? ` and ${names.length - mostNames} more` : "";
  return `write one of these: ${names.toSorted().slice(0, mostNames).map(safeText).join(", ")}${more}`;
}
