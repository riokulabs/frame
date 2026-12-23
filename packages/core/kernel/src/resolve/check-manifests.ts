// Which manifests can be used (RFC 8 rules 14 to 16). What they hold for each capability is judged later.
import type { ManifestRead } from "@unpublished/contracts";

/** The capabilities of a plugin whose manifest can be used, each with a version or a range that is not checked yet. */
export interface Declared {
  provides: Record<string, unknown>;
  requires: Record<string, unknown>;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Rule 2. */
const isCapabilityName = (name: string) => name.length <= 100 && /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/.test(name);

function declaredIn(read: ManifestRead | undefined): Declared | undefined {
  if (read?.ok !== true || !isObject(read.content) || read.content.format !== 1) {
    return undefined;
  }
  const { provides = {}, requires = {} } = read.content;
  return isObject(provides) &&
    isObject(requires) &&
    [...Object.keys(provides), ...Object.keys(requires)].every(isCapabilityName)
    ? { provides, requires }
    : undefined;
}

/** `plugins` holds each name once. Both results keep its order. */
export function checkManifests(plugins: readonly string[], manifests: ReadonlyMap<string, ManifestRead>) {
  const usable = new Map<string, Declared>();
  const unusable: string[] = [];
  for (const plugin of plugins) {
    const declared = declaredIn(manifests.get(plugin));
    if (declared === undefined) {
      unusable.push(plugin);
    } else {
      usable.set(plugin, declared);
    }
  }
  return { usable, unusable };
}
