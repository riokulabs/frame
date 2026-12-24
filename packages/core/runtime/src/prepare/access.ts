// The access rules of an app: who may do what (RFC 22 rules 1, 37 and 38).
import { type AccessProblem, type AccessRead, makeAccess } from "@unpublished/access";
import { allowedFor } from "@unpublished/actions";
import { type AppConfig, type CatalogAction, type LoadedApp, safeText, safeValue } from "@unpublished/contracts";
import type { ReadApp } from "@unpublished/kernel";
import type { Model } from "@unpublished/schema";
import { storedValue } from "./catalog.ts";
import type { OwnCode } from "./own-code.ts";

/** Deleted records do not stand in the tables that a question reads, so every record there is shown. */
const everyRecord = { and: [] };

interface Known {
  readonly model: Model;
  readonly catalog: readonly CatalogAction[];
  readonly own: OwnCode["access"];
  readonly actions: Pick<OwnCode, "definitions" | "places">;
  readonly made: OwnCode["made"];
  readonly plugins: ReadApp["plugins"];
  readonly mayUse: AppConfig["mayUse"];
  readonly holdsSecret: LoadedApp["holdsSecret"];
  readonly areSecretsRead: boolean;
  readonly testRole?: boolean | undefined;
}

/** What was made and is no export of a file in `access/` has no effect. Nobody would notice that (RFC 22 rule 1). */
function lost({ own, made, holdsSecret }: Pick<Known, "own" | "made" | "holdsSecret">): AccessProblem[] {
  const exported = new Set(own.map(({ value }) => value));
  return made
    .filter(({ rule }) => !exported.has(rule))
    .map(({ file, rule }) => {
      const name: unknown = rule.kind === "restriction" ? rule.right : rule.name;
      const which = typeof name === "string" && !holdsSecret(name) ? ` ${safeValue(name)}` : "";
      return {
        code: "access.invalid_rule",
        message: `This file makes the ${rule.kind}${which}, and no file in access/ exports it.`,
        where: [safeText(file)],
        fix: "export it from a file in access/, or take it out. A file that others share exports functions that make them.",
      };
    });
}

/** The names of the roles in `access/`, once `accessOf` has found no mistake in them. */
export const rolesIn = (own: OwnCode["access"]): readonly string[] =>
  own
    .map(({ value }) => Object(value))
    .flatMap((rule) => (storedValue(rule, "kind") === "role" ? [String(storedValue(rule, "name"))] : []));

/** The step `access`. Without a file in `access/` nobody may do anything. */
export function accessOf({ plugins, mayUse, made, actions, ...known }: Known): AccessRead {
  // The catalog is made, so each of them has a name. Reading it runs no code of the app.
  const nameOf = (definition: unknown) => Object.getOwnPropertyDescriptor(Object(definition), "name")?.value;
  const actionFiles = new Map(actions.places.map((file, index) => [nameOf(actions.definitions[index]), file]));
  const read = makeAccess({
    ...{ ...known, actionFiles, shown: () => everyRecord },
    plugins: plugins.map(({ name, key, manifest: { runsAs } }) => ({
      ...{ key, package: name, runsAs, mayUse: allowedFor(mayUse, name) },
    })),
  });
  const problems = [...(read.ok ? [] : read.problems), ...lost({ ...known, made })];
  return problems.length === 0 ? read : { ok: false, problems };
}
