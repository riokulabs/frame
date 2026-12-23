// Whether the app lets a plugin write the collections of others (RFC 14 rules 26, 55 to 58 and 64).
import { type AppConfig, safeText, safeValue } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import { oneOf } from "./check-names.ts";
import { type Author, type Draft, entryPlace, splitName } from "./from-code.ts";
import { entryAt, type Found } from "./place.ts";

/** The collections that the app lets this package write. The key of the plugin does not count (rule 56). */
export const allowedFor = (mayWrite: AppConfig["mayWrite"], packageName: string): readonly string[] =>
  mayWrite !== undefined && Object.hasOwn(mayWrite, packageName) ? (mayWrite[packageName] ?? []) : [];

/** Adds what is wrong to the report of each draft. Gives what is wrong in `mayWrite` itself. */
export function checkAllowed(model: Model, authors: readonly Author[], drafts: readonly Draft[]): Found[] {
  const owners = new Map([...model.collections, ...model.core].map(({ name, owner }) => [name, owner]));
  for (const draft of drafts) {
    checkWrites(draft, owners);
  }
  return authors.flatMap((author) => unknownIn(author, [...owners.keys()]));
}

const shown = (author: Author) =>
  author.package === undefined ? safeText(author.owner) : `${safeText(author.owner)} (${safeText(author.package)})`;
const entryOf = (author: Author) => `mayWrite[${safeValue(author.package ?? author.owner)}]`;

/** What nobody may write has another problem at the same place, and that one comes first (rule 17). */
function checkWrites({ author, name, writes, place, report }: Draft, owners: ReadonlyMap<string, string>): void {
  if (author.owner === "app") {
    return;
  }
  const allowed = new Set(author.mayWrite);
  for (const [index, text] of writes.entries()) {
    if (text === undefined) {
      continue;
    }
    const collection = owners.has(text) ? text : splitName(text).collection;
    if (owners.get(collection) === author.owner || allowed.has(collection)) {
      continue;
    }
    const other = safeText(collection);
    const subject = name === undefined ? "The definition" : safeText(name);
    report.found.push({
      code: "action.write_not_allowed",
      actions: name === undefined ? [] : [name],
      message:
        `${subject} says that it writes ${safeText(text)}, but the app does not let ${shown(author)} write ${other}. ` +
        `If the app allows it, this plugin, also in later versions, could create, change and delete all records of ${other}.`,
      fix: `if you want this, add ${safeValue(collection)} to ${entryOf(author)} in app.config.json. Otherwise take the plugin out.`,
      places: [entryAt(entryPlace({ place }, "writes"), index)],
    });
  }
}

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
