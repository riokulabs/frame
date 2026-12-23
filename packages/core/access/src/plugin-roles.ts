// The role that a plugin asks for in its manifest, and the roles that actions run as (RFC 22 rules 17 to 21).
import type { CheckedCondition } from "@unpublished/conditions";
import { type CatalogAction, closestName, type Ref, safeText, safeValue } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import type { ReadCondition } from "./read-function.ts";
import {
  checkKeys,
  coreRights,
  entriesOf,
  findRight,
  type ReadGrant,
  type Right,
  readRuleOf,
  rightOf,
} from "./read-rules.ts";
import type { Report } from "./report.ts";

export interface AskingPlugin {
  readonly key: string;
  readonly package: string;
  readonly runsAs?: unknown;
  /** The rights of others that the app allows to this package. */
  readonly mayUse: readonly string[];
}
interface Around {
  readonly model: Model;
  readonly catalog: readonly CatalogAction[];
  readonly report: Report;
  /** For a right that the app has to allow first. */
  readonly needsYes: Report;
}

export const roleOf = (key: string) => `${key}.system`;

/** The grants of its role. What is wrong is reported, and stops the app. */
export function readPluginRole(plugin: AskingPlugin, around: Around): readonly ReadGrant[] {
  const { report } = around;
  const role = entriesOf(plugin.runsAs);
  if (role === undefined) {
    return (report("runsAs", "This is no role.", "write an object with `role` and `grants`.") as undefined) ?? [];
  }
  checkKeys(role, ["role", "grants"], "runsAs", report);
  if (role.get("role") !== roleOf(plugin.key)) {
    const name = safeValue(roleOf(plugin.key));
    report("runsAs.role", `The role of this plugin has to be called ${name}.`, `write ${name}.`);
  }
  const grants = role.get("grants");
  if (!Array.isArray(grants)) {
    report("runsAs.grants", "A role needs a list of grants.", 'write a list of rights, such as ["ticket.read"].');
    return [];
  }
  return Array.from(
    grants,
    (grant: unknown, at) => readGrant(grant, `runsAs.grants[${at}]`, plugin, around) ?? [],
  ).flat();
}

function readGrant(
  given: unknown,
  place: string,
  plugin: AskingPlugin,
  { model, catalog, report, needsYes }: Around,
): ReadGrant | undefined {
  const isShort = typeof given === "string";
  const grant = isShort ? new Map<string, unknown>([["right", given]]) : entriesOf(given);
  if (!grant?.has("right")) {
    return report(place, "This is no grant.", "write the name of a right, or an object with `right`.") as undefined;
  }
  checkKeys(grant, ["right", "where", "check", "fields"], place, report);
  const around = { model, catalog, attributes: undefined, isWritten: true, report };
  const right = rightOf(grant.get("right"), isShort ? place : `${place}.right`, around);
  if (right !== undefined) {
    checkYes(right, place, plugin, { model, catalog, needsYes });
  }
  const read = readRuleOf(grant, right, place, around);
  if (read?.collection !== undefined) {
    // Without a `check`, that after a change is the one before.
    for (const condition of new Set([read.before, read.after ?? read.before])) {
      checkCondition(visitsOf(condition, read.collection), read.right, plugin, { model, catalog, needsYes });
    }
  }
  return read;
}

/** A record that a condition looks at: one that it compares a field of, or one that a relation leads to. */
interface Visit {
  readonly collection: Ref;
  readonly place: string;
  readonly isComparison: boolean;
}

/** All of them, in the order of the condition, each with its place in what was written. */
function visitsOf({ condition, place: start }: ReadCondition, about: Ref): readonly Visit[] {
  const visits: Visit[] = [];
  const visit = (one: CheckedCondition, collection: Ref, place: string): void => {
    if ("and" in one || "or" in one) {
      const [word, parts] = "and" in one ? ["and", one.and] : ["or", one.or];
      parts.forEach((part, index) => {
        visit(part, collection, `${place}.${word}[${index}]`);
      });
    } else if ("not" in one) {
      visit(one.not, collection, `${place}.not`);
    } else if ("relation" in one) {
      const { relation: _, collection: related, ...parts } = one;
      visits.push({ collection: related, place, isComparison: false });
      for (const [word, part] of Object.entries(parts)) {
        visit(part, related, `${place}.${word}`);
      }
    } else {
      visits.push({ collection, place, isComparison: true });
    }
  };
  visit(condition, about, start);
  return visits;
}

/**
 * Whoever may look at a field of a record learns what stands in it, and by a relation whether there is one. So for each
 * collection of others the plugin needs the right to read it. It is named once, at a comparison if there is one.
 */
function checkCondition(visits: readonly Visit[], asked: string, plugin: AskingPlugin, around: Asked) {
  const { key, mayUse } = plugin;
  const { model } = around;
  for (const { name, owner, id } of [...model.collections, ...model.core]) {
    const right = `${name}.read`;
    // A right that is asked for and not allowed was reported already.
    if (owner === key || right === asked || mayUse.includes(right)) {
      continue;
    }
    const there = visits.filter(({ collection }) => collection.owner === owner && collection.id === id);
    const place = (there.find(({ isComparison }) => isComparison) ?? there[0])?.place;
    if (place !== undefined) {
      const what = `This condition looks at records of ${safeText(name)}, which belongs to ${ownerNamed(owner)}`;
      askYes(right, place, `${what}, so the plugin needs the right ${safeValue(right)}.`, plugin, around);
    }
  }
}

const ownerNamed = (owner: string) => (owner === "app" ? "the app" : safeText(owner));
type Asked = Pick<Around, "model" | "catalog" | "needsYes">;

/** Says all that the app would allow, and names what stands in its list by a slip. A right that exists is none. */
function askYes(
  name: string,
  place: string,
  what: string,
  { package: from, mayUse }: AskingPlugin,
  around: Asked,
): void {
  const slip = closestName(
    name,
    mayUse.filter((one) => findRight(one, around) === undefined),
  );
  const repair = slip === undefined ? "add it" : `correct ${safeValue(slip)} to ${safeValue(name)}`;
  around.needsYes(
    place,
    `${what} If the app allows it, this plugin, also in later versions, could ${allowedBy(name, around)}.`,
    `${repair} under "mayUse" for ${safeValue(from)} in app.config.json, or take the plugin out.`,
  );
}

/** A yes is for the whole right, whatever the manifest asks for now (rule 19). */
function allowedBy(name: string, around: Asked): string {
  const { collection, isReading, keys = [] } = findRight(name, around) ?? {};
  if (collection === undefined) {
    return coreRights.get(name) ?? `run ${safeText(name)} with any input`;
  }
  const all = `all records of ${safeText(collection.name)}`;
  if (isReading === true) {
    return `read every field of ${all}`;
  }
  if (keys.includes("fields")) {
    return keys.includes("check")
      ? `change every field of ${all}`
      : `create records of ${safeText(collection.name)}, with any value in every field`;
  }
  return keys.includes("check") ? `run ${safeText(name)} for ${all}, with any input` : `delete ${all}`;
}

/** Whose it is stands in the model and the catalog. The name does not say it: a plugin can be called like a collection. */
function checkYes({ name, owners }: Right, place: string, plugin: AskingPlugin, around: Asked) {
  const other = owners.find((owner) => owner !== plugin.key);
  if (other !== undefined && !plugin.mayUse.includes(name)) {
    const what = `This plugin asks for the right ${safeValue(name)}, which belongs to ${ownerNamed(other)}.`;
    askYes(name, place, what, plugin, around);
  }
}

/** Without the role that an action names, the action could do nothing, or somebody would have to guess for it. */
export function checkActionRoles(
  catalog: readonly CatalogAction[],
  { roles, pluginRoles }: { readonly roles: ReadonlySet<string>; readonly pluginRoles: ReadonlySet<string> },
  reportFor: (action: CatalogAction) => Report,
): void {
  for (const action of catalog) {
    const { owner, runsAs } = action;
    const isOfApp = owner === "app";
    if (runsAs !== undefined && !(isOfApp ? roles.has(runsAs) : runsAs === roleOf(owner) && pluginRoles.has(runsAs))) {
      const fix = isOfApp ? "write the name of a role in access/." : roleOfPlugin(runsAs, roleOf(owner), pluginRoles);
      reportFor(action)("runsAs", `There is no role ${safeValue(runsAs)} for this action.`, fix);
    }
  }
}

/** What is wrong in the action, and what is missing in the manifest. */
function roleOfPlugin(given: string, role: string, known: ReadonlySet<string>): string {
  const repairs = [
    ...(given === role ? [] : [`write ${safeValue(role)}`]),
    ...(known.has(role) ? [] : [`add "runsAs" with the role ${safeValue(role)} to plugin.manifest.json`]),
  ];
  return `${repairs.join(", and ")}.`;
}
