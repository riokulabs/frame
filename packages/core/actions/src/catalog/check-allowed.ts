// Whether the app lets a plugin write the collections of others, also through what it calls (RFC 14 rules 26, 55 to 58
// and 64).
import { type AppConfig, type CatalogAction, safeText, safeValue } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import { oneOf } from "./check-names.ts";
import { type Draft as ActionDraft, type Author, entryPlace, splitName } from "./from-code.ts";
import { entryAt, type Found } from "./place.ts";

/** A hook is checked like an action, and is none of the definitions. */
type Draft = Omit<ActionDraft, "index">;

/** The collections that the app lets this package write. The key of the plugin does not count (rule 56). */
export const allowedFor = (mayWrite: AppConfig["mayWrite"], packageName: string): readonly string[] =>
  mayWrite !== undefined && Object.hasOwn(mayWrite, packageName) ? (mayWrite[packageName] ?? []) : [];

/** An action that others can call, with what its author says that it writes, and not with what follows from a delete. */
export type Callable = Pick<CatalogAction, "name" | "owner" | "writes" | "calls">;

/** Adds what is wrong to the report of each draft. Gives what is wrong in `mayWrite` itself. */
export function checkAllowed(
  model: Model,
  authors: readonly Author[],
  drafts: readonly Draft[],
  actions: readonly Callable[],
): Found[] {
  const owners = new Map([...model.collections, ...model.core].map(({ name, owner }) => [name, owner]));
  const byName = new Map(actions.map((action) => [action.name, action]));
  for (const draft of drafts.filter(({ author }) => author.owner !== "app")) {
    checkWrites(draft, owners);
    checkCalls(draft, owners, byName);
  }
  return authors.flatMap((author) => unknownIn(author, [...owners.keys()]));
}

const shown = (author: Author) =>
  author.package === undefined ? safeText(author.owner) : `${safeText(author.owner)} (${safeText(author.package)})`;
const entryOf = (author: Author) => `mayWrite[${safeValue(author.package ?? author.owner)}]`;

/** The collection that an entry of `writes` is about. One with that whole name wins (rule 22). */
const collectionIn = (entry: string, owners: ReadonlyMap<string, string>) =>
  owners.has(entry) ? entry : splitName(entry).collection;

/** What nobody may write has another problem at the same place, and that one comes first (rule 17). */
function checkWrites(draft: Draft, owners: ReadonlyMap<string, string>): void {
  const allowed = new Set(draft.author.mayWrite);
  for (const [index, text] of draft.writes.entries()) {
    const collection = text === undefined ? undefined : collectionIn(text, owners);
    if (text === undefined || collection === undefined) {
      continue;
    }
    if (owners.get(collection) !== draft.author.owner && !allowed.has(collection)) {
      refuse(draft, "writes", index, `writes ${safeText(text)}`, [collection]);
    }
  }
}

/** One problem for each entry, with all collections that need a yes. An entry with another problem keeps that one. */
function checkCalls(draft: Draft, owners: ReadonlyMap<string, string>, byName: ReadonlyMap<string, Callable>): void {
  const { author, calls, report } = draft;
  const allowed = new Set(author.mayWrite);
  for (const [index, text] of calls.entries()) {
    const { path } = entryAt(entryPlace(draft, "calls"), index);
    if (text === undefined || report.found.some(({ places: [place] }) => place.path === path)) {
      continue;
    }
    const written = new Set(reachedFrom(text, author.owner, byName).map((entry) => collectionIn(entry, owners)));
    const missing = [...written].filter(
      (name) => owners.has(name) && owners.get(name) !== author.owner && !allowed.has(name),
    );
    if (missing.length > 0) {
      const names = inWords(missing.sort().map(safeText));
      refuse(draft, "calls", index, `calls ${safeText(text)}, and that writes ${names}`, missing);
    }
  }
}

/**
 * What the action writes, and what it calls in turn. At an action of a plugin that ends: what such an action calls has the
 * yes that its own author got.
 */
function reachedFrom(name: string, asking: string, byName: ReadonlyMap<string, Callable>): string[] {
  const names = new Set([name]);
  const written: string[] = [];
  // A set also gives what is added to it on the way, and each entry once. So a circle ends.
  for (const next of names) {
    const action = byName.get(next);
    if (action === undefined || action.owner === asking) {
      continue;
    }
    written.push(...action.writes);
    if (action.owner === "app") {
      for (const call of action.calls) {
        names.add(call);
      }
    }
  }
  return written;
}

const inWords = (names: readonly string[]) => names.join(", ").replace(/, (?=[^,]*$)/u, " and ");

function refuse(
  { author, name, place, report }: Draft,
  entry: "writes" | "calls",
  index: number,
  what: string,
  collections: readonly string[],
): void {
  const subject = name === undefined ? "The definition" : safeText(name);
  const names = inWords(collections.map(safeText));
  report.found.push({
    code: "action.write_not_allowed",
    actions: name === undefined ? [] : [name],
    message:
      `${subject} says that it ${what}, but the app does not let ${shown(author)} write ${collections.length > 1 ? "them" : names}. ` +
      `If the app allows it, this plugin, also in later versions, could create, change and delete all records of ${names}.`,
    fix: `if you want this, add ${inWords(collections.map(safeValue))} to ${entryOf(author)} in app.config.json. ${closeEntry(author)}Otherwise take the plugin out.`,
    places: [entryAt(entryPlace({ place }, entry), index)],
  });
}

const closeEntry = ({ closeInMayWrite: name }: Author) =>
  name === undefined
    ? ""
    : `If mayWrite[${safeValue(name)}] is meant for it, correct that name: the app has no such plugin. `;

/** Rule 57. A number stands before the names of the authors, so these come first. */
function unknownIn(author: Author, collections: readonly string[]): Found[] {
  return [...(author.mayWrite ?? []).entries()]
    .filter(([, name]) => !collections.includes(name))
    .map(([index, name]) => ({
      code: "action.unknown_collection",
      actions: [],
      message: `The app lets ${shown(author)} write ${safeText(name)}, and no collection has this name.`,
      fix: `${oneOf(collections)}.`,
      places: [entryAt({ head: "app.config.json", path: entryOf(author), order: [0, author.owner] }, index)],
    }));
}
