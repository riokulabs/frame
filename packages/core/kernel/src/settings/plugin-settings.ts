// What a plugin gets as `ctx.settings` (RFC 10 rules 33 to 37).
import { inspect } from "node:util";
import { PluginError, type Settings, type SettingValue, safeText, safeValue } from "@unpublished/contracts";
import type { KnownPlugin } from "./check-given.ts";
import { isSecret } from "./secret.ts";

/** `values` holds each setting that has a value. No property has them, so only `get` and the texts give them. */
export function createSettings(
  { name: plugin, properties }: Pick<KnownPlugin, "name" | "properties">,
  values: ReadonlyMap<string, { value: unknown }>,
): Settings {
  // A list of its own: the one in the configuration can still be changed.
  const own = new Map(
    [...values].map(([name, { value }]) => [name, Array.isArray(value) ? Object.freeze([...value]) : value]),
  );
  const shown = () => Object.fromEntries([...own].map(([name, value]) => [name, isSecret(value) ? `${value}` : value]));
  const settings = {
    get<T extends SettingValue | undefined>(name: string): T {
      if (!Object.hasOwn(properties, name)) {
        throw undeclared(plugin, name);
      }
      return own.get(name) as T;
    },
    toJSON: shown,
    [inspect.custom]: shown,
  };
  return Object.freeze(settings);
}

/** For a plugin that nobody knows: every name is refused. */
export const noSettings = (plugin: string): Settings => createSettings({ name: plugin, properties: {} }, new Map());

const undeclared = (plugin: string, name: string) =>
  new PluginError(
    "plugin.undeclared_setting",
    `${safeText(plugin)} reads the setting ${safeValue(name)}, but does not say that it takes it.`,
    `add this line under "properties" in the "settings" of the manifest of ${safeText(plugin)}: ${safeValue(name)}: { "type": "<type>" }`,
  );
