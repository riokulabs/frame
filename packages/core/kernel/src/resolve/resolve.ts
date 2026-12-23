// Settles one provider for each capability, from the manifests alone (RFC 8 rules 13 to 28).
import type {
  AppPlugins,
  ManifestRead,
  PluginManifest,
  Resolution,
  ResolveOutcome,
  ResolveProblem,
} from "@unpublished/contracts";
import semver from "semver";

/** What is reported so far. The rest of a ResolveProblem says how to fix it. */
export type CapabilityProblem = Pick<ResolveProblem, "code" | "capability" | "chosen">;

export type SettleOutcome =
  Extract<ResolveOutcome, { ok: true }> | { ok: false; problems: readonly CapabilityProblem[] };

interface Capability {
  offers: { plugin: string; version: string }[];
  needs: { plugin: string; range: string }[];
  chosen: string | undefined;
}

export function resolve(app: AppPlugins, manifests: ReadonlyMap<string, ManifestRead>): SettleOutcome {
  const resolution: Resolution = { capabilities: [], needs: [] };
  const problems: CapabilityProblem[] = [];
  for (const [name, capability] of collectCapabilities(app, manifests)) {
    const { chosen, needs } = capability;
    const settled = settle(capability);
    if (typeof settled === "string") {
      problems.push({ code: settled, capability: name, ...(chosen === undefined ? {} : { chosen }) });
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
  manifests: ReadonlyMap<string, ManifestRead>,
): [name: string, capability: Capability][] {
  const found = new Map<string, Capability>();
  const at = (name: string): Capability => {
    const capability = found.get(name) ?? { offers: [], needs: [], chosen: undefined };
    found.set(name, capability);
    return capability;
  };
  // sort() compares as "<" does (rule 28).
  for (const plugin of [...new Set(app.plugins)].sort()) {
    const { provides, requires } = contentOf(manifests.get(plugin));
    for (const [name, version] of Object.entries(provides ?? {})) {
      at(name).offers.push({ plugin, version });
    }
    for (const [name, range] of Object.entries(requires ?? {})) {
      at(name).needs.push({ plugin, range });
    }
  }
  for (const [name, plugin] of Object.entries(app.providers ?? {})) {
    at(name).chosen = plugin;
  }
  return [...found].sort(([a], [b]) => (a < b ? -1 : 1));
}

// Rules 14 and 20 to 21 are not checked yet, so a manifest that cannot be used ends in an exception.
const contentOf = (read: ManifestRead | undefined) =>
  (read as { content: unknown }).content as Omit<PluginManifest, "provides" | "requires"> & {
    provides?: Record<string, string>;
    requires?: Record<string, string>;
  };

/** The provider, or the first line of rule 25 that applies. */
function settle({ offers, needs, chosen }: Capability): Capability["offers"][number] | ResolveProblem["code"] {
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
