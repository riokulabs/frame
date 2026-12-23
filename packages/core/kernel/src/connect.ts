// Gives a plugin its settings, and lets it call the providers of the capabilities that it needs (RFC 8 rules 41 to 52).
import {
  type Capabilities,
  type CapabilityName,
  type Client,
  type LoadedApp,
  type PasswordCheck,
  type PluginCode,
  type PluginContext,
  PluginError,
  type Resolution,
  type Settings,
  safeText,
  safeValue,
} from "@unpublished/contracts";
import { authCapability, isCapabilityName } from "./resolve/resolve.ts";
import { noSettings } from "./settings/settings.ts";
import { calledAt, noText, standingThere } from "./show-error.ts";

type Method = (ctx: PluginContext, input: unknown) => unknown;
type ContextOf = (plugin: string) => PluginContext;
type UsableService = Readonly<Record<string, unknown>>;

interface Connections {
  /** The plugins that were asked to stop. */
  stopped: Set<string>;
  /** Undefined when no plugin provides the capability. `caller` is a plugin, or undefined for code outside of them. */
  clientFor(capability: string, caller?: string): object | undefined;
}

/** By the `contextOf` of the app. */
const connections = new WeakMap<ContextOf, Connections>();

/**
 * From now on, no other plugin can call this one, also not through a context that it has already (RFC 11 rule 22).
 * It does nothing for a `contextOf` that `connect` did not make.
 */
export function refuseCalls(contextOf: ContextOf, plugin: string): void {
  connections.get(contextOf)?.stopped.add(plugin);
}

/**
 * The service of a provider, for whoever is no plugin, such as a check. It is called like from a plugin. Throws when no
 * plugin of the app provides the capability.
 */
export function serviceOf<N extends CapabilityName>(app: LoadedApp, capability: N): Client<Capabilities[N]> {
  const client = connections.get(app.contextOf)?.clientFor(capability);
  if (client === undefined) {
    throw notProvided(capability);
  }
  return client as Client<Capabilities[N]>;
}

/**
 * How the framework calls the plugin that the app chose to sign people in, which no plugin can (RFC 45 rule 3). Undefined
 * when no plugin provides that.
 */
export const authProviderOf = (app: LoadedApp): PasswordCheck | undefined =>
  connections.get(app.contextOf)?.clientFor(authCapability) as PasswordCheck | undefined;

/**
 * `resolution` has to come from `resolve`, and `settings` from `readSettings`. Throws when a provider has no usable
 * service (rule 50). A provider without any code was not loaded, and refuses each call (RFC 12 rule 21).
 */
export function connect(
  resolution: Resolution,
  code: ReadonlyMap<string, PluginCode>,
  settings: ReadonlyMap<string, Settings>,
): ContextOf {
  const stopped = new Set<string>();
  const settled = new Map(
    resolution.capabilities.map(({ name, provider }) => {
      const loaded = code.get(provider);
      return [
        name,
        { provider, service: loaded === undefined ? undefined : usableService(provider, name, loaded.services) },
      ];
    }),
  );
  const clientFor: Connections["clientFor"] = (name, caller) => {
    const found = settled.get(name);
    if (found === undefined) {
      return undefined;
    }
    const { provider, service } = found;
    if (service === undefined) {
      return clientOfNone(notLoaded(caller, name, provider));
    }
    const refusal = () =>
      provider !== caller && stopped.has(provider) ? notRunning(caller, name, provider) : undefined;
    return clientOf(service, () => contextOf(provider), refusal);
  };

  const contextOf = (plugin: string): PluginContext => {
    function use<N extends CapabilityName>(name: N) {
      const needed = resolution.needs.filter((need) => need.plugin === plugin).map(({ capability }) => capability);
      const client = needed.includes(name) ? clientFor(name, plugin) : undefined;
      if (client === undefined) {
        throw calledAt(use, name, undeclared(plugin, name, needed));
      }
      return client as Client<Capabilities[N]>;
    }
    return { use, settings: settings.get(plugin) ?? noSettings(plugin) };
  };
  connections.set(contextOf, { stopped, clientFor });
  return contextOf;
}

function usableService(provider: string, name: string, services: object = {}): UsableService {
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
function clientOf(
  service: UsableService,
  contextOfProvider: () => PluginContext,
  refusal: () => PluginError | undefined,
): object {
  const client: Record<string, (input: unknown) => unknown> = Object.create(null);
  for (const [name, method] of Object.entries(service)) {
    if (typeof method === "function") {
      // The provider works with its own context and is not told who calls (rule 43).
      client[name] = function call(input) {
        const error = refusal();
        return error === undefined
          ? (method as Method).call(service, contextOfProvider(), input)
          : Promise.reject(calledAt(call, name, error));
      };
    }
  }
  return client;
}

/** Nobody knows the methods of a service whose code was not loaded, so each name is one that refuses. */
const clientOfNone = (error: PluginError): object =>
  new Proxy(Object.create(null), {
    // With a `then`, an `await` of the client itself would already be a call.
    get: (_, name) => (typeof name === "string" && name !== "then" ? () => Promise.reject(error) : undefined),
  });

function undeclared(plugin: string, name: unknown, needed: readonly string[]): PluginError {
  const code = "plugin.undeclared_capability";
  if (typeof name !== "string") {
    const { message, fix } = noText(`${safeText(plugin)} uses a capability`, name, needed);
    return new PluginError(code, message, fix);
  }
  if (name === authCapability) {
    const message = `${safeText(plugin)} uses ${name}, and only the framework may call that.`;
    return new PluginError(code, message, "let people sign in through the addresses of the framework.");
  }
  return new PluginError(
    code,
    `${safeText(plugin)} uses ${isCapabilityName(name) ? name : safeValue(name)}, but does not say that it needs it.`,
    `add ${safeValue(name)}: "<range>" to "requires" of ${safeText(plugin)}, in plugin.manifest.json and in its code, or correct the name. ${standingThere(needed)}`,
  );
}

const notProvided = (name: string) =>
  new PluginError(
    "plugin.undeclared_capability",
    `No plugin of the app provides ${isCapabilityName(name) ? name : safeValue(name)}.`,
    "enable a plugin that provides it.",
  );

const shownCaller = (caller: string | undefined) =>
  caller === undefined ? "Code outside the plugins" : safeText(caller);

const notLoaded = (caller: string | undefined, name: string, provider: string) =>
  new PluginError(
    "plugin.not_running",
    `${shownCaller(caller)} calls ${safeText(name)}, but the code of ${safeText(provider)}, which provides it, was not loaded.`,
    `name ${safeText(provider)} in "only" too.`,
  );

const notRunning = (caller: string | undefined, name: string, provider: string) =>
  new PluginError(
    "plugin.not_running",
    `${shownCaller(caller)} calls ${safeText(name)}, but ${safeText(provider)}, which provides it, was asked to stop.`,
    `finish such calls before the ${caller === undefined ? "app is stopped" : `stop of ${safeText(caller)} ends`}.`,
  );

const unusable = (provider: string, name: string) =>
  new PluginError(
    "plugin.manifest_mismatch",
    `${safeText(provider)} provides ${safeText(name)}, but its code has no usable service for it: a plain object with a method.`,
    `write the service in the code of ${safeText(provider)} as an object with its methods, not as a class, or take ${safeValue(name)} out of "provides" in its manifest.`,
  );
