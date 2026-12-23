// The text of a lock file (RFC 15 rules 2 to 12). The same app always gives the same text.
import { type AppConfig, type Resolution, writeJson } from "@unpublished/contracts";

export interface PluginToLock {
  /** The name of its package. */
  name: string;
  version: string | null;
  manifest: Readonly<Record<string, unknown>>;
}

type Entry = readonly [name: string, value: unknown];

/** `plugins` is sorted by name already, and so are the capabilities of a resolution. */
export function lockText(
  { providers = {} }: AppConfig,
  { capabilities }: Resolution,
  plugins: readonly PluginToLock[],
): string {
  const settled = capabilities.map(({ name, provider, version }): Entry => {
    const chosen = Object.hasOwn(providers, name);
    return [name, new Map<string, unknown>(Object.entries({ provider, version, chosen }))];
  });
  const enabled = plugins.map(({ name, version, manifest }): Entry => {
    return [name, new Map<string, unknown>(Object.entries({ version, manifest }))];
  });
  const file = new Map<string, unknown>([
    ["format", 1],
    ["capabilities", new Map(settled)],
    ["plugins", new Map(enabled)],
  ]);
  return writeJson(file);
}
