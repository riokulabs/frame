// Settles one provider for each capability, from the manifests alone (RFC 8 rules 13 to 28).
import type { AppPlugins, ManifestRead, Resolution, ResolveOutcome, ResolveProblem } from "@unpublished/contracts";
import semver from "semver";
import { checkManifests, type Declared } from "./check-manifests.ts";

/** What is reported so far. The rest of a ResolveProblem says how to fix it. */
export type CapabilityProblem = Pick<ResolveProblem, "code" | "capability" | "plugin" | "chosen" | "invalid">;

export type SettleOutcome =
  Extract<ResolveOutcome, { ok: true }> | { ok: false; problems: readonly CapabilityProblem[] };

interface Capability {
  offers: { plugin: string; version: string }[];
  needs: { plugin: string; range: string }[];
  chosen: string | undefined;
  /** What rules 20 and 21 refuse. It stands neither in `offers` nor in `needs`. */
  invalid: ResolveProblem["invalid"];
}

export function resolve(app: AppPlugins, manifests: ReadonlyMap<string, ManifestRead>): SettleOutcome {
  // sort() compares as "<" does (rule 28).
  const { usable, unusable } = checkManifests([...new Set(app.plugins)].sort(), manifests);
  if (unusable.length > 0) {
    return {
      ok: false,
      problems: unusable.map((plugin) => ({ code: "plugin.invalid_manifest", plugin, invalid: [] })),
    };
  }
  const resolution: Resolution = { capabilities: [], needs: [] };
  const problems: CapabilityProblem[] = [];
  for (const [name, capability] of collectCapabilities(app, usable)) {
    const { chosen, needs, invalid } = capability;
    const settled = settle(capability);
    if (typeof settled === "string") {
      problems.push({ code: settled, capability: name, ...(chosen === undefined ? {} : { chosen }), invalid });
    } else {
      resolution.capabilities.push({ name, provider: settled.plugin, version: settled.version });
      resolution.needs.push(...needs.map((need) => ({ capability: name, ...need })));
    }
  }
  return problems.length === 0 ? { ok: true, resolution } : { ok: false, problems };
}

/** Everything that rule 19 names, sorted by capability, and inside each by plugin. */
function collectCapabilities(
  app: AppPlugins,
  plugins: ReadonlyMap<string, Declared>,
): [name: string, capability: Capability][] {
  const found = new Map<string, Capability>();
  const at = (name: string): Capability => {
    const capability = found.get(name) ?? { offers: [], needs: [], chosen: undefined, invalid: [] };
    found.set(name, capability);
    return capability;
  };
  for (const [plugin, { provides, requires }] of plugins) {
    for (const [name, version] of Object.entries(provides)) {
      if (typeof version === "string" && semver.valid(version) === version) {
        at(name).offers.push({ plugin, version });
      } else {
        at(name).invalid.push({ plugin, field: "provides", value: version });
      }
    }
    for (const [name, range] of Object.entries(requires)) {
      if (typeof range === "string" && semver.validRange(range) !== null) {
        at(name).needs.push({ plugin, range });
      } else {
        at(name).invalid.push({ plugin, field: "requires", value: range });
      }
    }
  }
  for (const [name, plugin] of Object.entries(app.providers ?? {})) {
    at(name).chosen = plugin;
  }
  return [...found].sort(([a], [b]) => (a < b ? -1 : 1));
}

/** The provider, or the first line of rule 25 that applies. */
function settle({ offers, needs, chosen, invalid }: Capability): Capability["offers"][number] | ResolveProblem["code"] {
  if (invalid.length > 0) {
    return "plugin.invalid_manifest";
  }
  const [first, second] = offers;
  const provider = chosen === undefined ? first : offers.find(({ plugin }) => plugin === chosen);
  if (provider === undefined) {
    return chosen === undefined ? "plugin.missing_capability" : "plugin.invalid_choice";
  }
  if (chosen === undefined && second !== undefined) {
    return "plugin.several_providers";
  }
  return needs.every(({ range }) => semver.satisfies(provider.version, range))
    ? provider
    : "plugin.incompatible_capability";
}
