// Finds the manifest of each plugin and reads it, without loading any code (RFC 8 rules 10 to 12).
import { findPackageJSON } from "node:module";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { type AppPlugins, type ManifestRead, readJson } from "@unpublished/contracts";
import { isPackageName } from "./read-config.ts";
import { readOrdinary } from "./read-ordinary.ts";

const maximumDepth = 20;

/** Where the package is that `seenFrom` would get, whatever it lists under `exports` (rule 10). */
export function packageFolder(name: string, seenFrom: URL): string | undefined {
  if (!isPackageName(name)) {
    return undefined; // Node.js would look for it too, also outside the app.
  }
  try {
    const file = findPackageJSON(name, seenFrom);
    return file === undefined ? undefined : dirname(file);
  } catch {
    return undefined;
  }
}

async function readManifest(name: string, seenFrom: URL): Promise<ManifestRead> {
  const folder = packageFolder(name, seenFrom);
  if (folder === undefined) {
    return { ok: false, reason: "package_not_found" };
  }
  // `folder` may be reached through a link, as pnpm makes them. What the manifest holds gets into the lock file, so a
  // link to a private file is not followed.
  const read = await readOrdinary(join(folder, "plugin.manifest.json"), { mayBeLink: false });
  if (!read.ok) {
    return { ok: false, reason: "no_manifest" };
  }
  const json = readJson(read.bytes, maximumDepth);
  if (!json.ok) {
    const { mistake } = json;
    return { ok: false, reason: "not_json", ...(mistake === undefined ? {} : { mistake }) };
  }
  return json.repeated.length > 0 ? { ok: false, reason: "name_twice" } : { ok: true, content: json.value, folder };
}

/** The manifest of each plugin of the app, or why there is none. Nothing in it is judged. */
export async function readManifests(appFolder: string, app: AppPlugins): Promise<ReadonlyMap<string, ManifestRead>> {
  // From a file in the folder: seen from the folder itself, Node.js begins one folder higher.
  const seenFrom = pathToFileURL(join(resolve(appFolder), "app.config.json"));
  const names = [...new Set(app.plugins)];
  return new Map(await Promise.all(names.map(async (name) => [name, await readManifest(name, seenFrom)] as const)));
}
