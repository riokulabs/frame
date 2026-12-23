// Gives a plugin its settings, and lets it call the providers of the capabilities that it needs (RFC 8 rules 41 to 52).
import {
  type Capabilities,
  type CapabilityName,
  type Client,
  type PluginCode,
  type PluginContext,
  PluginError,
  type Resolution,
  type Settings,
  safeText,
  safeValue,
} from "@unpublished/contracts";
import { isCapabilityName } from "./resolve/resolve.ts";
import { noSettings } from "./settings/settings.ts";

type Method = (ctx: PluginContext, input: unknown) => unknown;
type UsableService = Readonly<Record<string, unknown>>;

/** `resolution` has to come from `resolve`, and `settings` from `readSettings`. Throws when a provider has no usable service (rule 50). */
export function connect(
  resolution: Resolution,
  code: ReadonlyMap<string, PluginCode>,
  settings: ReadonlyMap<string, Settings>,
): (plugin: string) => PluginContext {
  const settled = new Map(
    resolution.capabilities.map(({ name, provider }) => [
      name,
      { provider, service: serviceOf(provider, name, code.get(provider)?.services) },
    ]),
  );

  const contextOf = (plugin: string): PluginContext => ({
    use<N extends CapabilityName>(name: N) {
      const found = settled.get(name);
      if (found === undefined || !resolution.needs.some((need) => need.plugin === plugin && need.capability === name)) {
        throw undeclared(plugin, name);
      }
      return clientOf(found.service, () => contextOf(found.provider)) as Client<Capabilities[N]>;
    },
    settings: settings.get(plugin) ?? noSettings(plugin),
  });
  return contextOf;
}

function serviceOf(provider: string, name: string, services: object = {}): UsableService {
  const service: unknown = Object.hasOwn(services, name) ? (services as UsableService)[name] : undefined;
  if (!isUsable(service)) {
    throw unusable(provider, name);
  }
  return service;
}

/** A plain object with at least one function of its own (rule 50). */
function isUsable(service: unknown): service is UsableService {
  if (typeof service !== "object" || service === null) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(service);
  return (
    (prototype === Object.prototype || prototype === null) &&
    Object.values(service).some((entry) => typeof entry === "function")
  );
}

/** Has the service's own functions and nothing else, also nothing inherited (rule 42). */
function clientOf(service: UsableService, contextOfProvider: () => PluginContext): object {
  const client: Record<string, (input: unknown) => unknown> = Object.create(null);
  for (const [name, method] of Object.entries(service)) {
    if (typeof method === "function") {
      // The provider works with its own context and is not told who calls (rule 43).
      client[name] = (input) => (method as Method).call(service, contextOfProvider(), input);
    }
  }
  return client;
}

const undeclared = (plugin: string, name: string) =>
  new PluginError(
    "plugin.undeclared_capability",
    `${safeText(plugin)} uses ${isCapabilityName(name) ? name : safeValue(name)}, but does not say that it needs it.`,
    `add this line under "requires" in the manifest of ${safeText(plugin)}: ${safeValue(name)}: "<range>"`,
  );

const unusable = (provider: string, name: string) =>
  new PluginError(
    "plugin.manifest_mismatch",
    `${safeText(provider)} provides ${safeText(name)}, but its code has no usable service for it: a plain object with a method.`,
    `write the service in the code of ${safeText(provider)} as an object with its methods, not as a class, or take ${safeValue(name)} out of "provides" in its manifest.`,
  );
