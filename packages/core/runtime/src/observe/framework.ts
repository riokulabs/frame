// Where the framework stands: here in the package of this folder, and once it is installed in the one package of all.
import { findPackageJSON } from "node:module";
import { dirname } from "node:path";
import { versionIn } from "@unpublished/kernel";

/** All packages of the framework share one version. */
export async function versionOfFramework(): Promise<string | null | undefined> {
  const manifest = findPackageJSON(import.meta.url);
  return manifest === undefined ? undefined : versionIn(dirname(manifest));
}
