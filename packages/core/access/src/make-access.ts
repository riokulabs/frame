// Checks the access rules of an app, all of them in one run (RFC 22 rules 1 to 3 and 23).
import type { Plain } from "@unpublished/conditions";
import { type CatalogAction, type Ref, safeText, safeValue } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import type { Report } from "./read-function.ts";
import { entriesOf, type ReadGrant, readGrants } from "./read-rules.ts";
import { type RuleOf, rulesOf } from "./rule-of.ts";

export interface AccessProblem {
  readonly code: "access.invalid_rule" | "access.needs_yes" | "access.wide_child" | "access.cannot_create";
  readonly message: string;
  readonly where: readonly string[];
  readonly fix: string;
}

export interface AccessOptions {
  readonly model: Model;
  readonly catalog: readonly CatalogAction[];
  /** The exports of the files in `access/`. */
  readonly own: readonly { readonly file: string; readonly name: string; readonly value: unknown }[];
  readonly plugins: readonly {
    readonly key: string;
    readonly package: string;
    readonly runsAs?: unknown;
    readonly mayUse: readonly string[];
  }[];
  /** Which records are not deleted (RFC 21 rule 16). */
  readonly shown: (collection: Ref) => Plain;
}

export interface Access {
  /** Always gives a rule. One that fits nothing says `never`. */
  readonly ruleOf: RuleOf;
}
export type AccessRead =
  | { readonly ok: true; readonly access: Access; readonly warnings: readonly AccessProblem[] }
  | { readonly ok: false; readonly problems: readonly AccessProblem[] };

const roleName = /^[a-z][a-z0-9-]{0,39}$/u;
const reserved = ["owner", "public"];
/** By `kind`, the keys that `defineRole` and the others give. */
const kinds: Readonly<Record<string, readonly string[]>> = {
  role: ["kind", "name", "written"],
  restriction: ["kind", "right", "written"],
  attribute: ["kind", "name", "written"],
};

export function makeAccess({ model, catalog, own, plugins, shown }: AccessOptions): AccessRead {
  const problems: AccessProblem[] = [];
  const roles = new Map<string, readonly ReadGrant[]>();
  /** Where each name of a role stands. */
  const named = new Map<string, string[]>();
  for (const { file, name, value } of own) {
    const at = `${safeText(file)}: ${safeText(name)}`;
    const report = reporting(problems, at);
    const given = entriesOf(value);
    const kind = kindOf(given);
    if (kind !== "role") {
      reportOther(report, kind);
      continue;
    }
    const role = given?.get("name");
    if (checkName(report, role)) {
      named.set(role, [...(named.get(role) ?? []), `${at}: name`]);
    }
    const grants = readGrants(given?.get("written"), { model, catalog, report });
    if (typeof role === "string") {
      roles.set(role, grants);
    }
  }
  for (const [name, where] of [...named].filter(([, places]) => places.length > 1)) {
    const message = `${where.length} roles are called ${safeValue(name)}.`;
    problems.push({ code: "access.invalid_rule", message, where, fix: "give each role a name of its own." });
  }
  for (const plugin of plugins.filter(({ runsAs }) => runsAs !== undefined)) {
    const message = "A plugin cannot have a role of its own yet, so its hooks and jobs may do nothing.";
    const report = reporting(problems, `${safeText(plugin.package)}: plugin.manifest.json`);
    report("runsAs", message, "take the plugin out until it can.");
  }
  return problems.length > 0
    ? { ok: false, problems }
    : { ok: true, access: { ruleOf: rulesOf(roles, shown) }, warnings: [] };
}

const reporting =
  (problems: AccessProblem[], at: string): Report =>
  (place, message, fix) => {
    problems.push({ code: "access.invalid_rule", message, where: [place === "" ? at : `${at}: ${place}`], fix });
  };

function kindOf(given: ReadonlyMap<string, unknown> | undefined): string | undefined {
  const kind = given?.get("kind");
  const keys = typeof kind === "string" && Object.hasOwn(kinds, kind) ? kinds[kind] : undefined;
  return keys !== undefined && given?.size === keys.length && keys.every((key) => given.has(key))
    ? String(kind)
    : undefined;
}

function reportOther(report: Report, kind: string | undefined) {
  if (kind === undefined) {
    const fix = "export only what `defineRole`, `defineRestriction` or `defineAttribute` gives.";
    report("", "This export is no role, restriction or attribute.", fix);
    return;
  }
  // Left out without a word, a restriction would let everybody through.
  const message =
    kind === "restriction"
      ? "A restriction cannot be used yet, so nothing would be held back by it."
      : "An attribute cannot be used yet, so no rule can ask for it.";
  report("", message, "take it out until it can.");
}

function checkName(report: Report, name: unknown): name is string {
  if (typeof name !== "string" || !roleName.test(name)) {
    const fix = "start with a small letter. Then come small letters, digits and hyphens, 40 characters at most.";
    report("name", `${safeValue(name)} cannot be the name of a role.`, fix);
    return false;
  }
  if (reserved.includes(name)) {
    report("name", `The name ${safeValue(name)} is kept for later.`, "take another name.");
  }
  return true;
}
