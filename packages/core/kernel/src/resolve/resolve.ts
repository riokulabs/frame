// Settles one provider for each capability, from the manifests alone (RFC 8 rules 13 to 28).
import type { AppPlugins, ManifestRead, Resolution, ResolveOutcome, ResolveProblem } from "@unpublished/contracts";
import semver from "semver";
import { authCapability, checkManifests, type Declared } from "./check-manifests.ts";
import {
  type Capability,
  type CapabilityCode,
  describeCircle,
  describeManifest,
  describeProblem,
} from "./describe-problem.ts";
import { findCircles } from "./start-order.ts";

export { authCapability, isCapabilityName } from "./check-manifests.ts";
export { startOrder } from "./start-order.ts";

/** `framework` is the version that is there. */
export function resolve(
  app: AppPlugins,
  manifests: ReadonlyMap<string, ManifestRead>,
  framework: string,
): ResolveOutcome {
  // sort() compares as "<" does (rule 28).
  const { usable, unusable } = checkManifests([...new Set(app.plugins)].sort(), manifests, framework);
  if (unusable.size > 0) {
    return { ok: false, problems: [...unusable].map(([plugin, fault]) => describeManifest(plugin, fault, framework)) };
  }
  const resolution: Resolution = { capabilities: [], needs: [] };
  const problems: ResolveProblem[] = [];
  for (const [name, capability] of collectCapabilities(app, usable)) {
    const settled = settle(name, capability);
    if (typeof settled === "string") {
      problems.push(describeProblem(settled, name, capability, (plugin) => usable.has(plugin)));
    } else {
      resolution.capabilities.push({ name, provider: settled.plugin, version: settled.version });
      resolution.needs.push(...capability.needs.map((need) => ({ capability: name, ...need })));
    }
  }
  if (problems.length === 0) {
    problems.push(...findCircles([...usable.keys()], resolution).map(describeCircle));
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
      if (name !== authCapability && typeof range === "string" && semver.validRange(range) !== null) {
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

/** The provider, or the first line of rule 25 that applies. For `core.auth`, see RFC 45 rule 2. */
function settle(
  name: string,
  { offers, needs, chosen, invalid }: Capability,
): Capability["offers"][number] | CapabilityCode {
  if (invalid.length > 0) {
    return "plugin.invalid_manifest";
  }
  const [first, second] = offers;
  const provider = chosen === undefined ? first : offers.find(({ plugin }) => plugin === chosen);
  if (provider === undefined) {
    return chosen === undefined ? "plugin.missing_capability" : "plugin.invalid_choice";
  }
  if (chosen === undefined && name === authCapability) {
    return "plugin.not_chosen";
  }
  if (chosen === undefined && second !== undefined) {
    return "plugin.several_providers";
  }
  return needs.every(({ range }) => semver.satisfies(provider.version, range))
    ? provider
    : "plugin.incompatible_capability";
}
