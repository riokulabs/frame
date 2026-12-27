// Which manifests can be used (RFC 8 rules 14 to 16). What they hold for each capability is judged later.
import type { JsonMistake, ManifestRead } from "@unpublished/contracts";
import { readRange, releaseOf } from "./framework-range.ts";

/** The capabilities of a plugin whose manifest can be used, each with a version or a range that is not checked yet. */
export interface Declared {
  provides: Record<string, unknown>;
  requires: Record<string, unknown>;
}

/** What makes a manifest unusable. The lines are those of rule 14, in its order. */
export interface ManifestFault {
  line:
    | "package"
    | "file"
    | "json"
    | "twice"
    | "content"
    | "framework"
    | "misfit"
    | "format"
    | "provides"
    | "requires"
    | "names";
  /** Those that break rule 2, each once. */
  names: string[];
  /** Why it is not JSON, if that is known. */
  mistake?: JsonMistake;
  /** What it says about the framework, if that is wrong or does not fit. */
  range?: unknown;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Whoever provides it lets people in. So the app always chooses the plugin, and only the framework calls it (RFC 45 rules 2 and 3). */
export const authCapability = "core.auth";

/** Rule 2. */
export const isCapabilityName = (name: string) =>
  name.length <= 100 && /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/.test(name);

const reasons = { package_not_found: "package", no_manifest: "file", not_json: "json", name_twice: "twice" } as const;

/** The capabilities of a plugin, or the first line that applies. `framework` is the version that is there. */
function declaredIn(read: ManifestRead | undefined, framework: string): Declared | ManifestFault {
  const fault = (line: ManifestFault["line"], names: string[] = []): ManifestFault => ({ line, names });
  if (read?.ok !== true) {
    const mistake = read?.mistake;
    return {
      ...fault(read === undefined ? "package" : reasons[read.reason]),
      ...(mistake === undefined ? {} : { mistake }),
    };
  }
  if (!isObject(read.content)) {
    return fault("content");
  }
  const { format, framework: given, provides = {}, requires = {} } = read.content;
  // Before everything else: a plugin for a newer version may have entries that this one does not know.
  const range = readRange(given);
  if (!range?.test(releaseOf(framework))) {
    return { ...fault(range === undefined ? "framework" : "misfit"), range: given };
  }
  if (format !== 1) {
    return fault("format");
  }
  if (!isObject(provides)) {
    return fault("provides");
  }
  if (!isObject(requires)) {
    return fault("requires");
  }
  const names = new Set([...Object.keys(provides), ...Object.keys(requires)].filter((name) => !isCapabilityName(name)));
  return names.size === 0 ? { provides, requires } : fault("names", [...names].sort());
}

/** `plugins` holds each name once. Both results keep its order. */
export function checkManifests(
  plugins: readonly string[],
  manifests: ReadonlyMap<string, ManifestRead>,
  framework: string,
) {
  const usable = new Map<string, Declared>();
  const unusable = new Map<string, ManifestFault>();
  for (const plugin of plugins) {
    const declared = declaredIn(manifests.get(plugin), framework);
    if ("line" in declared) {
      unusable.set(plugin, declared);
    } else {
      usable.set(plugin, declared);
    }
  }
  return { usable, unusable };
}
