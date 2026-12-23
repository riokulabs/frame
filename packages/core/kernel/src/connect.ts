// Lets a plugin call the providers of the capabilities that it needs (RFC 8 rules 41 to 52).
import {
  type Capabilities,
  type CapabilityName,
  type Client,
  type PluginCode,
  type PluginContext,
  PluginError,
  type Resolution,
  safeText,
  safeValue,
} from "@unpublished/contracts";

type Method = (ctx: PluginContext, input: unknown) => unknown;

/** `resolution` has to come from `resolve`. */
export function connect(
  resolution: Resolution,
  code: ReadonlyMap<string, PluginCode>,
): (plugin: string) => PluginContext {
  const providers = new Map(resolution.capabilities.map(({ name, provider }) => [name, provider]));

  const contextOf = (plugin: string): PluginContext => ({
    use<N extends CapabilityName>(name: N) {
      const provider = providers.get(name);
      if (
        provider === undefined ||
        !resolution.needs.some((need) => need.plugin === plugin && need.capability === name)
      ) {
        throw undeclared(plugin, name);
      }
      // Rule 50 is not checked yet: a provider without a service gives an object without methods.
      const services = code.get(provider)?.services as Record<string, Record<string, Method>>;
      return clientOf(services[name] ?? {}, () => contextOf(provider)) as Client<Capabilities[N]>;
    },
  });
  return contextOf;
}

/** The provider works with its own context and is not told who calls (rule 43). */
const clientOf = (service: Record<string, Method>, contextOfProvider: () => PluginContext) =>
  Object.fromEntries(
    Object.entries(service)
      .filter(([, method]) => typeof method === "function")
      .map(([name, method]) => [name, (input: unknown) => method.call(service, contextOfProvider(), input)]),
  );

const undeclared = (plugin: string, name: string) =>
  new PluginError(
    "plugin.undeclared_capability",
    `${safeText(plugin)} uses ${safeText(name)}, but does not say that it needs it.`,
    `add this line under "requires" in the manifest of ${safeText(plugin)}: ${safeValue(name)}: "<range>"`,
  );
