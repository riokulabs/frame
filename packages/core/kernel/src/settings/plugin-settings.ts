// What a plugin gets as `ctx.settings` (RFC 10 rules 33 to 37).
import { inspect } from "node:util";
import { PluginError, type Settings, type SettingValue, safeText, safeValue } from "@unpublished/contracts";
import { calledAt, noText, standingThere } from "../show-error.ts";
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
  function get<T extends SettingValue | undefined>(name: string): T {
    if (!Object.hasOwn(properties, name)) {
      throw calledAt(get, name, undeclared(plugin, name, Object.keys(properties)));
    }
    return own.get(name) as T;
  }
  const settings = {
    get,
    toJSON: shown,
    [inspect.custom]: shown,
  };
  return Object.freeze(settings);
}

/** For a plugin that nobody knows: every name is refused. */
export const noSettings = (plugin: string): Settings => createSettings({ name: plugin, properties: {} }, new Map());

function undeclared(plugin: string, name: unknown, stated: readonly string[]): PluginError {
  const code = "plugin.undeclared_setting";
  if (typeof name !== "string") {
    const { message, fix } = noText(`${safeText(plugin)} reads a setting`, name, stated);
    return new PluginError(code, message, fix);
  }
  return new PluginError(
    code,
    `${safeText(plugin)} reads the setting ${safeValue(name)}, but does not say that it takes it.`,
    `add ${safeValue(name)}: { "type": "<type>" } to "properties" in "settings" of ${safeText(plugin)}, in plugin.manifest.json, or correct the name. ${standingThere(stated)}`,
  );
}
