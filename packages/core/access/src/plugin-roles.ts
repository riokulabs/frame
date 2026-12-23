// The role that a plugin asks for in its manifest, and the roles that actions run as (RFC 22 rules 17 to 21).
import { type CatalogAction, safeText, safeValue } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import { checkKeys, entriesOf, type ReadGrant, type Right, readRuleOf, rightOf } from "./read-rules.ts";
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
    checkYes(right, place, plugin, needsYes);
  }
  return readRuleOf(grant, right, place, around);
}

/** Whose it is stands in the model and the catalog. The name does not say it: a plugin can be called like a collection. */
function checkYes(
  { name, owners }: Right,
  place: string,
  { key, package: from, mayUse }: AskingPlugin,
  needsYes: Report,
) {
  const other = owners.find((owner) => owner !== key);
  if (other !== undefined && !mayUse.includes(name)) {
    const whose = other === "app" ? "the app" : safeText(other);
    const fix = `add it under "mayUse" for ${safeValue(from)} in app.config.json, or take the plugin out.`;
    needsYes(place, `This plugin asks for the right ${safeValue(name)}, which belongs to ${whose}.`, fix);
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
      const fix = isOfApp
        ? "write the name of a role in access/."
        : `write ${safeValue(roleOf(owner))}, and add "runsAs" to the manifest of the plugin.`;
      reportFor(action)("runsAs", `There is no role ${safeValue(runsAs)} for this action.`, fix);
    }
  }
}
