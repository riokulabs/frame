// The access rules of an app: who may do what (RFC 22 rules 1, 37 and 38).
import { type AccessRead, makeAccess, type WorkedOutField } from "@unpublished/access";
import { allowedFor } from "@unpublished/actions";
import {
  type AppConfig,
  type CatalogAction,
  type LoadedApp,
  type LoadProblem,
  safeValue,
} from "@unpublished/contracts";
import type { ReadApp } from "@unpublished/kernel";
import type { Model } from "@unpublished/schema";
import type { OwnCode } from "./own-code.ts";

/** Deleted records do not stand in the tables that a question reads, so every record there is shown. */
const everyRecord = { and: [] };

interface Known {
  readonly model: Model;
  readonly catalog: readonly CatalogAction[];
  readonly own: OwnCode["entries"];
  readonly plugins: ReadApp["plugins"];
  readonly mayUse: AppConfig["mayUse"];
  readonly holdsSecret: LoadedApp["holdsSecret"];
  readonly areSecretsRead: boolean;
  readonly testRole?: boolean | undefined;
  readonly workedOut?: readonly WorkedOutField[] | undefined;
}

/** The names of the roles of the app, once `accessOf` has found no mistake in them. */
export const rolesIn = (own: OwnCode["entries"]): readonly string[] =>
  own.filter(({ kind }) => kind === "role").map(({ name }) => name);

/**
 * Whoever signs up gets this role, and nobody looks at them before. So it is one of the app itself, and none of those can
 * be called `core.owner`. With many companies there is none at all: nobody could say into which one a stranger belongs.
 */
export function wrongSignUpRole(core: LoadedApp["core"], roles: readonly string[]): readonly LoadProblem[] {
  const role = core.get<string | undefined>("signUpRole");
  const isForMany = core.get<string>("workspaces") === "many";
  const possible = isForMany ? [] : roles;
  if (role === undefined || possible.includes(role)) {
    return [];
  }
  const why = isForMany
    ? "cannot be used in an app with many companies: nobody could say into which one somebody belongs who signs up."
    : "names no role that somebody can get by signing up.";
  return [
    {
      ...{ code: "settings.invalid_value", plugins: [], where: ['settings["core"]["signUpRole"]'] },
      message: `"signUpRole" of core ${why}`,
      fix: `${
        possible.length === 0
          ? "take it out"
          : `write one of these, or take it out: ${possible.map((name) => safeValue(name)).join(", ")}`
      }. Mostly it stands in .env, as APP__CORE__SIGN_UP_ROLE.`,
    },
  ];
}

const rules: readonly string[] = ["role", "restriction", "attribute"];

/** The step `access`. Without a role nobody may do anything. */
export function accessOf({ plugins, mayUse, own, ...known }: Known): AccessRead {
  return makeAccess({
    ...{ ...known, shown: () => everyRecord },
    own: own
      .filter(({ kind }) => rules.includes(kind))
      .map(({ file, exportedAs, definition }) => ({ file, name: exportedAs, value: definition })),
    // The catalog is made, so each action has a name.
    actionFiles: new Map(own.filter(({ kind }) => kind === "action").map(({ name, file }) => [name, file])),
    plugins: plugins.map(({ name, key, manifest: { runsAs } }) => ({
      ...{ key, package: name, runsAs, mayUse: allowedFor(mayUse, name) },
    })),
  });
}
