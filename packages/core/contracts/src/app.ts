// An app: its configuration, and what loading it gives (RFC 9).
import type { PluginContext } from "./capabilities.ts";
import type { Resolution } from "./resolution.ts";

export interface AppPlugins {
  plugins: readonly string[];
  /** The chosen provider of a capability, by the name of its package. */
  providers?: Record<string, string>;
}

export interface AppConfig extends AppPlugins {
  app: string;
  /** The collections of others that a plugin may write, by the name of its package. Look it up as an own entry. */
  mayWrite?: Record<string, readonly string[]>;
}

export type LoadCode =
  | "app.config_not_loaded"
  | "app.invalid_config"
  | "plugin.duplicate_key"
  | "plugin.invalid_manifest"
  | "plugin.load_failed"
  | "plugin.manifest_mismatch";

export interface LoadProblem {
  code: LoadCode;
  /** Names of packages. None for a problem of the configuration. */
  plugins: string[];
  message: string;
  where: string[];
  fix: string;
}

export interface LoadedApp {
  config: AppConfig;
  resolution: Resolution;
  plugins: { name: string; key: string; folder: string }[];
  contextOf(plugin: string): PluginContext;
}
