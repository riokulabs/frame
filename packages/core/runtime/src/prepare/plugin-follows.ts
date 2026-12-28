// What a plugin may hear of the records of others. Its `follow` runs with every change, so nobody can ask for each record whether
// the plugin may read it: it has to be allowed to read all of them, or the app does not start.
import type { Access } from "@unpublished/access";
import type { FollowCode, Follows } from "@unpublished/actions";
import { type CatalogAction, type EntryProblem, safeText, safeValue } from "@unpublished/contracts";
import type { Collection, Model } from "@unpublished/schema";
import type { Catalog } from "./catalog.ts";

interface About {
  readonly model: Pick<Model, "collections">;
  readonly catalog: Pick<Catalog, "actions" | "follows">;
  readonly access: Pick<Access, "ruleOf" | "wholly">;
}
type Read =
  { readonly ok: true; readonly follows: Follows } | { readonly ok: false; readonly problems: readonly EntryProblem[] };

/** Gives the code of each plugin the names of the fields that it may hear of, or says what it may not follow. */
export function heldToRights({ model, catalog, access }: About): Read {
  const collections = new Map(model.collections.map((one) => [one.name, one]));
  const problems: EntryProblem[] = [];
  const follows = new Map(
    [...catalog.follows].map(([event, all]) => {
      const collection = collections.get(event.slice(0, event.lastIndexOf(".")));
      const codes = all.map((code) => {
        if (code.owner === "app" || collection === undefined) {
          return code;
        }
        const principals = [{ kind: "system", roles: [`${code.owner}.system`] }] as const;
        const right = `${collection.name}.read`;
        const covers = (field: Collection["fields"][number]) => access.wholly(principals, right, field);
        if (collection.owner !== code.owner) {
          const found = whyNot({ event, collection, code, covers }, catalog.actions.catalog, {
            isWhole: access.wholly(principals, right),
            isRestricted: access.ruleOf(principals, right).must.length > 0,
          });
          problems.push(...found);
        }
        const heard = collection.fields.filter((field) => field.owner === code.owner || covers(field));
        return { ...code, hears: new Set(heard.map(({ name }) => name)) };
      });
      return [event, codes] as const;
    }),
  );
  return problems.length > 0 ? { ok: false, problems } : { ok: true, follows };
}

interface Followed {
  readonly event: string;
  readonly collection: Collection;
  readonly code: FollowCode;
  readonly covers: (field: Collection["fields"][number]) => boolean;
}
function whyNot(
  { event, collection, code, covers }: Followed,
  actions: readonly CatalogAction[],
  { isWhole, isRestricted }: { readonly isWhole: boolean; readonly isRestricted: boolean },
): readonly EntryProblem[] {
  const [name, plugin] = [safeText(collection.name), safeText(code.owner)];
  const right = safeValue(`${collection.name}.read`);
  const problem = (why: string, fix: string): EntryProblem => ({
    code: "job.invalid_definition",
    message: `The plugin ${plugin} follows ${safeText(event)}, so it would hear of records of ${name} that it may not read: ${why}`,
    where: [safeText(code.file)],
    fix,
  });
  if (isRestricted) {
    return [
      problem(
        `the app has a restriction for reading ${name}.`,
        "take the plugin out. If the app needs this, follow the event in the app, and start an action of the plugin.",
      ),
    ];
  }
  if (!isWhole) {
    return [
      problem(
        `its role has no grant for ${right} without a condition.`,
        `if the plugin is yours, add ${right} to the grants of "runsAs" in plugin.manifest.json, without "where". Otherwise tell its author.`,
      ),
    ];
  }
  // The name of such an event says what stands in the field now.
  const states = new Set(
    actions
      .filter(({ source, emits }) => source === "transition" && emits.includes(event))
      .flatMap(({ output }) => Object.values(output).map(({ settings }) => settings["field"])),
  );
  return collection.fields
    .filter((field) => states.has(`${collection.name}.${field.name}`) && !covers(field))
    .map((field) =>
      problem(
        `the event says what stands in ${safeText(field.name)}, and its grant does not cover this field.`,
        `if the plugin is yours, add ${safeValue(field.name)} to "fields" of its grant for ${right}. Otherwise tell its author.`,
      ),
    );
}
