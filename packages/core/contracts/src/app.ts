// An app: its configuration, and what loading it gives (RFC 9).
import type { PluginContext } from "./capabilities.ts";
import type { LockProblem } from "./lock.ts";
import type { PluginCode } from "./plugin.ts";
import type { RegistryEntry } from "./registry.ts";
import type { Resolution } from "./resolution.ts";
import type { Secret, Settings } from "./settings.ts";
import type { AppMode } from "./state.ts";

export interface AppPlugins {
  plugins: readonly string[];
  /** The chosen provider of a capability, by the name of its package. */
  providers?: Record<string, string>;
}

export interface AppConfig extends AppPlugins {
  app: string;
  /** The collections of others that a plugin may write, by the name of its package. Look it up as an own entry. */
  mayWrite?: Record<string, readonly string[]>;
  /** The rights to what belongs to others that a plugin may use, in the same form (RFC 22 rule 19). */
  mayUse?: Record<string, readonly string[]>;
  /** The events of others that an action names and that a plugin may follow, in the same form. */
  mayHear?: Record<string, readonly string[]>;
  /** The collections of others whose records a plugin may keep from being deleted, in the same form (RFC 13 rule 90). */
  mayHold?: Record<string, readonly string[]>;
  /**
   * What the app opens of the routes of a plugin, by the name of its package and then by method and address, such as
   * "GET /surveys/:id". It has to say the same as the route.
   */
  mayOpen?: Record<string, Readonly<Record<string, Opened>>>;
  /** By the key of a plugin, or `core` for the framework, as they are written there: other places can give other values. */
  settings?: Record<string, unknown>;
}

/** What is allowed at an address: who may call it, and whether it reads with the role of its plugin. */
export interface Opened {
  readonly from?: "anyone" | "signed";
  readonly runsAs?: true;
}

export type LoadCode =
  | "app.config_not_loaded"
  | "app.invalid_config"
  | "app.similar_folder"
  | "plugin.address_taken"
  | "plugin.duplicate_key"
  | "plugin.invalid_manifest"
  | "plugin.load_failed"
  | "plugin.manifest_mismatch";

export type SettingsCode =
  | "settings.file_not_loaded"
  | "settings.unknown"
  | "settings.invalid_value"
  | "settings.missing"
  | "settings.secret_missing";

/** The app would be open to others (RFC 31). */
export type SafetyCode = "security.unsafe_start";

/** Of the files with the app's own code (RFC 20). */
export type AppCode = "app.load_failed" | "app.unexpected_file" | "app.unsupported_folder";

export interface LoadProblem {
  code: LoadCode | SettingsCode | SafetyCode | AppCode;
  /** Names of packages. None for a problem of the app itself. */
  plugins: string[];
  message: string;
  where: string[];
  fix: string;
}

/** Where one kind of what the app measures goes. Both can hold the key for the tool. */
export interface TelemetryTarget {
  readonly url: Secret;
  readonly headers: Readonly<Record<string, Secret>>;
}
export interface TelemetryWarning {
  readonly code: "telemetry.not_encrypted" | "telemetry.ignored";
  readonly plugins: [];
  readonly message: string;
  readonly where: string[];
  readonly fix: string;
}
export interface TelemetrySettings {
  readonly numbers?: TelemetryTarget;
  /** `share`: how many of the traces are sent that neither failed nor were slow, from 0 to 1. */
  readonly traces?: TelemetryTarget & { readonly share: number };
  readonly warnings: readonly TelemetryWarning[];
}

export interface LoadedApp {
  config: AppConfig;
  resolution: Resolution;
  /** Those whose code is loaded, in the order in which they start. */
  plugins: {
    name: string;
    key: string;
    folder: string;
    code: PluginCode;
    /** What it brings, as it was when its code was loaded. */
    entries: readonly RegistryEntry[];
    /** The addresses in its manifest, if it answers requests (RFC 36 rule 24). */
    answers?: readonly string[];
  }[];
  contextOf(plugin: string): PluginContext;
  /** The settings of the framework itself, such as the password of the database. No plugin gets them. */
  core: Settings;
  /** `because` is the setting that keeps the app from being in development (RFC 31 rule 4). */
  mode: { readonly mode: AppMode; readonly because?: string };
  /** The same on two servers when their settings are the same. A secret counts only as set or not set. */
  settingsMark: string;
  /** Nothing if nobody has set an address to send to, or if `core.telemetry` is `false`. */
  telemetry?: TelemetrySettings;
  /** The full real path of the folder of the app. */
  folder: string;
  /** Whether a text contains the value of a secret setting of any plugin. Ask before you write a text of an error. */
  holdsSecret(text: string): boolean;
  /** The app was loaded for a check: not as a whole, but with the code of these plugins only (RFC 12). */
  only?: readonly string[];
  /** Whether the whole app is what its lock file records. It is there only with `only` (RFC 15 rule 25). */
  lock?: "fits" | LockProblem;
}
