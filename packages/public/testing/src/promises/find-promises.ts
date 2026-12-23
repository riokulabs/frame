// Finds the package whose promises count for a run (RFC 12 rules 8 to 12). Runs no code of any package.
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { safeText } from "@unpublished/contracts";
import { packageFolder } from "@unpublished/kernel";
import type { ContractProblem } from "../report.ts";
import {
  type Declared,
  fileName,
  isObject,
  type Package,
  type PromisesRead,
  readPackageJson,
  readPromises,
} from "./read-promises.ts";

export interface Search {
  /** The app's, or the one in which an author works on a plugin. */
  readonly folder: string;
  readonly capability: string;
  /** The package to be checked. Its own promises count only when it is named. */
  readonly provider: string;
  /** The package that whoever starts the run names. Then no other is looked at. */
  readonly declaredBy?: string;
}
export type Found = (
  | { readonly ok: true; readonly declared?: Declared }
  | { readonly ok: false; readonly problems: readonly ContractProblem[] }
) & {
  /** Packages whose file does not say for which capability it is, sorted by name. */
  readonly passedOver: readonly string[];
};

const lists = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];

/** Without `declared`, no package that counts declares the capability. */
export async function findPromises({ folder, capability, provider, declaredBy }: Search): Promise<Found> {
  const own = await readOwn(folder);
  const names = declaredBy === undefined ? [...own.names, own.name].filter((name) => name !== provider) : [declaredBy];
  const reads = await Promise.all(
    [...new Set(names)].sort().map(async (name) => {
      const at = placeOf(name, folder, own.name);
      return { name, read: at === undefined ? undefined : await readPromises({ name, folder: at }) };
    }),
  );
  const read = reads.flatMap((entry) => (entry.read === undefined ? [] : [{ name: entry.name, read: entry.read }]));
  const isUnclear = (entry: { read: PromisesRead }) => capabilityOf(entry.read) === undefined;
  const passedOver = declaredBy === undefined ? read.filter(isUnclear).map(({ name }) => name) : [];
  const counting = read.filter(
    (entry) => capabilityOf(entry.read) === capability || (declaredBy !== undefined && isUnclear(entry)),
  );
  const [first, ...others] = counting;
  if (first === undefined) {
    return { ok: true, passedOver };
  }
  if (others.length > 0) {
    const problem = severalDeclare(
      capability,
      counting.map(({ name }) => name),
    );
    return { ok: false, problems: [problem], passedOver };
  }
  return { ...first.read, passedOver };
}

const capabilityOf = (read: PromisesRead) => (read.ok ? read.declared.capability : read.capability);

/**
 * The name of the folder's own package, and those in its lists. Nothing when its `package.json` cannot be read: whoever
 * loads the app of this folder names that mistake.
 */
async function readOwn(folder: string): Promise<{ readonly name: string; readonly names: readonly string[] }> {
  const content = await readPackageJson(folder);
  return {
    name: typeof content.name === "string" ? content.name : ".",
    names: lists.flatMap((list) => {
      const packages = content[list];
      return isObject(packages) ? Object.keys(packages) : [];
    }),
  };
}

/** The folder's own name always means the folder, also when an installed package has it (rule 10). */
function placeOf(name: string, folder: string, ownName: string): Package["folder"] | undefined {
  // From a file in the folder: seen from the folder itself, Node.js begins one folder higher.
  return name === ownName ? folder : packageFolder(name, pathToFileURL(join(resolve(folder), "package.json")));
}

const severalDeclare = (capability: string, names: readonly string[]): ContractProblem => ({
  code: "contract.invalid_promises",
  plugins: [...names],
  message: `Several packages declare ${safeText(capability)}: ${names.map(safeText).join(", ")}.`,
  where: names.map((name) => `${safeText(name)}: ${fileName}`),
  fix: "name the one that counts for this run.",
});
