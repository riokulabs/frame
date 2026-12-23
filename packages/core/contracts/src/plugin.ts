// A plugin as its author writes it: the code and the manifest (RFC 8, 9 and 11).
import type { Capabilities, CapabilityName, PluginContext, Service } from "./capabilities.ts";

declare global {
  /** Node.js and browsers say what it has. The types of this package know only the language itself. */
  interface AbortSignal {}
}

export interface PluginCode {
  key: string;
  /** The exact version of each capability. */
  provides?: Record<string, string>;
  /** The range of versions of each capability. */
  requires?: Record<string, string>;
  services?: { [N in CapabilityName]?: Service<Capabilities[N]> };
  /** The plugin is ready when this has finished. The signal is aborted when nobody waits any more. */
  start?(ctx: PluginContext, signal: AbortSignal): unknown;
  stop?(ctx: PluginContext): unknown;
}

/** What a usable manifest holds. The values under `provides` and `requires` are not checked yet. */
export interface PluginManifest {
  format: 1;
  key: string;
  /** The file with the code, seen from the folder of the plugin. */
  module: string;
  provides?: Record<string, unknown>;
  requires?: Record<string, unknown>;
  /** What the plugin takes. It is checked before the values are (RFC 10). */
  settings?: unknown;
}

export type ManifestRead =
  | { ok: true; content: unknown; folder: string }
  | { ok: false; reason: "package_not_found" | "no_manifest" | "not_json" | "name_twice" };
