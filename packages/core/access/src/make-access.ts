// Checks the access rules of an app, all of them in one run (RFC 22 rules 1 to 3, 23 and 26).
import type { Plain } from "@unpublished/conditions";
import { type CatalogAction, ownerRole, type Ref, safeText, safeValue } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import { type HasRight, hasRightIn } from "./can.ts";
import { type Everywhere, everywhereIn } from "./everywhere.ts";
import type { ReadAttribute } from "./expand.ts";
import { type MissingFor, missingIn } from "./holds.ts";
import { checkTogether, type Written } from "./limits.ts";
import { type AskingPlugin, checkActionRoles, readPluginRole, roleOf } from "./plugin-roles.ts";
import type { ReadCondition } from "./read-function.ts";
import { type ReadRestriction, readAttribute, readRestriction } from "./read-restriction.ts";
import {
  type Around,
  coreRights,
  entriesOf,
  findRight,
  namesOfRights,
  type ReadGrant,
  readGrants,
  readRuleOf,
  rightOf,
} from "./read-rules.ts";
import { type Report, reporting, secretText, toAuthor, withoutSecret } from "./report.ts";
import { type PastOf, type RuleOf, rulesOf } from "./rule-of.ts";
import { type AboutRecord, type Uses, usesIn, type Wholly, whollyIn } from "./uses.ts";
import { type NamedRole, warningsOf } from "./warnings.ts";
import { type WorkedOutField, widerFieldsOf } from "./worked-out.ts";

export interface AccessProblem {
  readonly code:
    | "access.invalid_rule"
    | "access.needs_yes"
    | "access.wide_child"
    | "access.cannot_create"
    | "access.cannot_link"
    | "access.wider_field";
  readonly message: string;
  readonly where: readonly string[];
  readonly fix: string;
}

export interface AccessOptions {
  readonly model: Model;
  readonly catalog: readonly CatalogAction[];
  /** The file of each action of the app, by its name. */
  readonly actionFiles?: ReadonlyMap<string, string>;
  /** The exports of the files in `access/`. */
  readonly own: readonly { readonly file: string; readonly name: string; readonly value: unknown }[];
  readonly plugins: readonly AskingPlugin[];
  /** Whether a text holds a secret of the app. A problem never shows one. */
  readonly holdsSecret: (text: string) => boolean;
  /** With `false`, `holdsSecret` knows none, and no text of an error is shown (RFC 26 rule 18). */
  readonly areSecretsRead?: boolean | undefined;
  /** Which records are not deleted (RFC 21 rule 16). */
  readonly shown: (collection: Ref) => Plain;
  /** Adds the role `test.all`, which may do everything that a role can allow. Only for tests of an app (RFC 33 rule 14). */
  readonly testRole?: boolean | undefined;
  /** What the code of a planned migration works out. Whoever would see more by it is named in the warnings. */
  readonly workedOut?: readonly WorkedOutField[] | undefined;
}

export interface Access {
  /** Always gives a rule. One that fits nothing says `never`. */
  readonly ruleOf: RuleOf;
  readonly pastOf: PastOf;
  readonly everywhere: Everywhere;
  readonly uses: Uses;
  readonly wholly: Wholly;
  readonly missingFor: MissingFor;
  readonly hasRight: HasRight;
}
export type AccessRead =
  | { readonly ok: true; readonly access: Access; readonly warnings: readonly AccessProblem[] }
  | { readonly ok: false; readonly problems: readonly AccessProblem[] };

/** By `kind`, the keys that `defineRole` and the others give. */
const kinds: Readonly<Record<string, readonly string[]>> = {
  role: ["kind", "name", "written"],
  restriction: ["kind", "right", "written"],
  attribute: ["kind", "name", "written"],
};
const names = {
  role: {
    pattern: /^[a-z][a-z0-9-]{0,39}$/u,
    reserved: ["public"],
    fix: "start with a small letter. Then come small letters, digits and hyphens, 40 characters at most.",
  },
  attribute: {
    pattern: /^[a-z][a-zA-Z0-9]{0,39}$/u,
    reserved: ["member"],
    fix: "start with a small letter. Then come letters and digits, 40 characters at most.",
  },
};

/** What an owner may do, and nothing else: it opens no record of the app (RFC 38 rule 9, RFC 39 rule 30). */
const rightsOfOwner = [
  ...["core.member.read", "core.member.update", "core.role.give", "core.role.take", "core.role.list"],
  ...["core.token.create", "core.token.list", "core.token.stop"],
];

/** No file can give a role this name, because of its dot. */
const testRoleName = "test.all";

export function makeAccess(options: AccessOptions): AccessRead {
  const { model, catalog, actionFiles, plugins, holdsSecret, shown, testRole } = options;
  const problems: AccessProblem[] = [];
  const written: Written[] = [];
  const named: NamedRole[] = [];
  const { roles, restrictions } = readOwn(options, { problems, written, named });
  const pluginRoles = new Map<string, readonly ReadGrant[]>();
  const ofPlugins = new Set<string>();
  for (const plugin of plugins.filter(({ runsAs }) => runsAs !== undefined)) {
    const at = `${safeText(plugin.package)}: plugin.manifest.json`;
    const reportAs = (code: AccessProblem["code"]) => {
      const isOfPlugin = code === "access.invalid_rule";
      const report = reporting(problems, at, { file: at, holdsSecret, code, isOfPlugin });
      report.saw(plugin);
      return report;
    };
    const [report, needsYes] = [reportAs("access.invalid_rule"), reportAs("access.needs_yes")];
    const grants = readPluginRole(plugin, { model, catalog, report, needsYes });
    pluginRoles.set(roleOf(plugin.key), grants);
    named.push({ name: roleOf(plugin.key), at, isOfPlugin: true, grants });
    const conditions = grants.flatMap((grant) => writtenIn(at, grant.right, [grant.before, grant.after]));
    written.push(...conditions);
    for (const one of conditions) {
      ofPlugins.add(one.at);
    }
  }
  const names = { roles: new Set(roles.keys()), pluginRoles: new Set(pluginRoles.keys()) };
  const packages = new Map(plugins.map((plugin) => [plugin.key, plugin.package]));
  checkActionRoles(catalog, names, ({ name, owner, runsAs }) => {
    const from = packages.get(owner);
    const inFile = owner === "app" ? actionFiles?.get(name) : undefined;
    const author = from === undefined ? inFile : `${owner} (${from})`;
    const at = author === undefined ? safeText(name) : `${safeText(author)}: ${safeText(name)}`;
    const file = `actions of ${safeText(owner)}`;
    const report = reporting(problems, at, { file, holdsSecret, isOfPlugin: owner !== "app" });
    report.saw([name, runsAs, inFile]);
    return report;
  });
  const collections = new Map([...model.collections, ...model.core].map((one) => [`${one.owner}.${one.id}`, one.name]));
  const readingOf = ({ owner, id }: Ref) => `${collections.get(`${owner}.${id}`)}.read`;
  checkTogether(written, readingOf, ({ where, message, fix, rights }) => {
    // The rights as they are: in the message they are cut, and half a secret would not be found.
    const text = rights.some(holdsSecret) ? secretText : message;
    const isOfPlugin = where.every((at) => ofPlugins.has(at));
    problems.push({ code: "access.invalid_rule", message: text, where, fix: isOfPlugin ? toAuthor(fix) : fix });
  });
  // Both roles come after the check of the actions. None may run as an owner: otherwise code could hand out roles.
  const ofOwner = reporting(problems, ownerRole, { file: ownerRole, holdsSecret });
  roles.set(ownerRole, grantsOfOwner({ model, catalog, attributes: undefined, report: ofOwner }));
  if (testRole === true) {
    const report = reporting(problems, testRoleName, { file: testRoleName, holdsSecret });
    roles.set(testRoleName, everyGrant({ model, catalog, attributes: undefined, report }));
  }
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const { ruleOf, pastOf } = rulesOf({ roles, pluginRoles, restrictions, shown, readingOf });
  const restricted = new Set(restrictions.map(({ right }) => right));
  const wider = widerFieldsOf(options.workedOut ?? [], { model, roles: named, restrictions });
  const warnings = [...wider, ...warningsOf({ model, roles: named, restricted })].map((one) =>
    withoutSecret(one, holdsSecret),
  );
  const uses = usesIn([
    ...named.flatMap(({ grants }) => grants.flatMap(aboutRecord)),
    ...restrictions.map(({ collection, must }) => ({ collection, condition: must })),
  ]);
  const reads = { everywhere: everywhereIn(model, ruleOf), wholly: whollyIn(ruleOf) };
  const missingFor = missingIn({ roles, shown, readingOf, ...reads });
  return {
    ...{ ok: true, warnings },
    access: { ruleOf, pastOf, uses, ...reads, missingFor, hasRight: hasRightIn(options, reads) },
  };
}

/** Without a target there is no record, so there is no condition either. */
const aboutRecord = ({ collection, before, after = before }: ReadGrant): AboutRecord[] =>
  collection === undefined ? [] : [before, after].map((condition) => ({ collection, condition }));

/** Each condition once: without a `check`, that after a change is the one before. */
const writtenIn = (at: string, right: string, conditions: readonly (ReadCondition | undefined)[]): Written[] =>
  [...new Set(conditions)].flatMap((one) =>
    one === undefined ? [] : [{ right, size: one.size, at: `${at}: ${one.place}` }],
  );

/** Also for an action that the catalog does not have yet. */
const grantsOfOwner = (around: Around): readonly ReadGrant[] =>
  rightsOfOwner.flatMap((name) => {
    const right = findRight(name, around) ?? { name, owners: ["core"], keys: [] };
    return readRuleOf(new Map(), right, name, around) ?? [];
  });

/** One for each right, without a condition. Each names all fields: without a list, those of plugins are left out (rule 8). */
function everyGrant(around: Around): readonly ReadGrant[] {
  const { model, catalog } = around;
  const reading = [...model.collections, ...model.core].map(({ name }) => `${name}.read`);
  return [...reading, ...coreRights.keys(), ...namesOfRights(catalog)].flatMap((name) => {
    const right = rightOf(name, name, around);
    const collection = right?.keys.includes("fields") === true ? right.collection : undefined;
    const fields = collection !== undefined && "fields" in collection ? collection.fields : [];
    const names = fields.map((field) => field.name);
    return readRuleOf(new Map(names.length === 0 ? [] : [["fields", names]]), right, name, around) ?? [];
  });
}

/** An export with a name, and where that stands. */
interface Named {
  readonly at: string;
  readonly value: unknown;
}

/** What the files in `access/` say. */
function readOwn(
  { model, catalog, own, holdsSecret, areSecretsRead }: AccessOptions,
  found: { readonly problems: AccessProblem[]; readonly written: Written[]; readonly named: NamedRole[] },
) {
  const { problems, written } = found;
  const all = own.map(({ file, name, value }) => {
    const at = holdsSecret(name) ? safeText(file) : `${safeText(file)}: ${safeText(name)}`;
    const report = reporting(problems, at, { file, holdsSecret, areSecretsRead });
    report.saw(value); // Before anything of it is made safe and cut. Half a secret would not be found.
    const given = entriesOf(value) ?? new Map<string, unknown>();
    return { at, value, given, kind: kindOf(given), report };
  });
  const attributes = new Map<string, ReadAttribute>();
  const roles = new Map<string, readonly ReadGrant[]>();
  const restrictions: ReadRestriction[] = [];
  const named = { role: new Map<string, Named[]>(), attribute: new Map<string, Named[]>() };
  const nameIn = (kind: keyof typeof named, { at, value, given, report }: (typeof all)[number]) => {
    const name = given.get("name");
    if (checkName(report, kind, name)) {
      named[kind].set(name, [...(named[kind].get(name) ?? []), { at: `${at}: name`, value }]);
    }
    return typeof name === "string" ? name : undefined;
  };
  // First, because every role and restriction may use them.
  for (const one of all.filter(({ kind }) => kind === "attribute")) {
    const name = nameIn("attribute", one);
    const attribute = readAttribute(one.given, { model, report: one.report });
    // `principal.member` stays the member, whatever somebody calls so.
    if (name !== undefined && name !== "member") {
      attributes.set(name, attribute);
    }
  }
  for (const one of all.filter(({ kind }) => kind !== "attribute")) {
    const { given, kind, report } = one;
    const around = { model, catalog, attributes, report };
    if (kind === "role") {
      const name = nameIn("role", one);
      const grants = readGrants(given.get("written"), around);
      written.push(...grants.flatMap((grant) => writtenIn(one.at, grant.right, [grant.before, grant.after])));
      if (name !== undefined) {
        roles.set(name, grants);
        found.named.push({ name, at: one.at, isOfPlugin: false, grants });
      }
    } else if (kind === "restriction") {
      const read = readRestriction(given, around);
      if (read !== undefined) {
        restrictions.push(read);
        written.push(...writtenIn(one.at, read.right, [read.must]));
      }
    } else {
      const fix =
        "export only what `defineRole`, `defineRestriction` or `defineAttribute` gives. What several files share stands outside access/.";
      report("", "This export is no role, restriction or attribute.", fix);
    }
  }
  for (const kind of ["attribute", "role"] as const) {
    for (const [name, all] of [...named[kind]].filter(([, places]) => places.length > 1)) {
      const isOne = all.every(({ value }) => value === all[0]?.value);
      const text = isOne
        ? `The ${kind} ${safeValue(name)} is exported ${all.length} times.`
        : `${all.length} ${kind}s are called ${safeValue(name)}.`;
      problems.push({
        ...{ code: "access.invalid_rule", message: holdsSecret(name) ? secretText : text },
        where: all.map(({ at }) => at),
        fix: isOne
          ? "export it once. A file in access/ needs no other one to pass it on."
          : `give each ${kind} a name of its own.`,
      });
    }
  }
  return { roles, restrictions };
}

function kindOf(given: ReadonlyMap<string, unknown>): string | undefined {
  const kind = given.get("kind");
  const keys = typeof kind === "string" && Object.hasOwn(kinds, kind) ? kinds[kind] : undefined;
  return keys !== undefined && given.size === keys.length && keys.every((key) => given.has(key))
    ? String(kind)
    : undefined;
}

function checkName(report: Report, kind: keyof typeof names, name: unknown): name is string {
  const { pattern, reserved, fix } = names[kind];
  if (typeof name !== "string" || !pattern.test(name)) {
    report("name", `${safeValue(name)} cannot be the name of ${kind === "role" ? "a role" : "an attribute"}.`, fix);
    return false;
  }
  if (reserved.includes(name)) {
    const why = kind === "role" ? "is kept for later" : "stands for the member who asks";
    report("name", `The name ${safeValue(name)} ${why}.`, "take another name.");
  }
  return true;
}
