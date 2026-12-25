// The access rules of an app: who may do what (RFC 22 rules 1, 37 and 38).
import { type AccessRead, makeAccess } from "@unpublished/access";
import { allowedFor } from "@unpublished/actions";
import type { AppConfig, CatalogAction, LoadedApp } from "@unpublished/contracts";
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
}

/** The names of the roles of the app, once `accessOf` has found no mistake in them. */
export const rolesIn = (own: OwnCode["entries"]): readonly string[] =>
  own.filter(({ kind }) => kind === "role").map(({ name }) => name);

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
