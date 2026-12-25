// A plugin as its author writes it: the code and the manifest.

import type { HookDefinition, HookEffects } from "./actions/actions.ts";
import type { AuthProvider } from "./auth-provider.ts";
import type { Capabilities, CapabilityName, PluginContext, Service } from "./capabilities.ts";
import type { ActionDefinition } from "./define-action.ts";
import type { Described, Description } from "./described.ts";
import type { EdgeAnswer, EdgeContext, EdgeRequest } from "./edge.ts";
import type { JobDefinition } from "./jobs/jobs.ts";
import type { JsonMistake } from "./json-text.ts";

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
  actions?: readonly ActionDefinition[];
  hooks?: readonly HookDefinition[];
  jobs?: readonly JobDefinition[];
  services?: { [N in CapabilityName]?: Service<Capabilities[N]> } & { "core.auth"?: AuthProvider };
  /** The plugin is ready when this has finished. The signal is aborted when nobody waits any more. */
  start?(ctx: PluginContext, signal: AbortSignal): unknown;
  stop?(ctx: PluginContext): unknown;
  /** For an edge: answers one request to an address in `answers` of the manifest (RFC 36 rule 25). */
  answer?(ctx: EdgeContext, request: EdgeRequest): Promise<EdgeAnswer>;
  /** For an edge: what it offers, and the documents about it. It is called once, at the start (RFC 37 rule 27). */
  describe?(about: Described): Description;
}

/** What a usable manifest holds. The values under `provides` and `requires` are not checked yet. */
export interface PluginManifest {
  format: 1;
  key: string;
  /** The file with the code, seen from the folder of the plugin. */
  module: string;
  provides?: Record<string, unknown>;
  requires?: Record<string, unknown>;
  /** The name of each action in the code. */
  actions?: readonly string[];
  /** Each hook in the code, with what it says there. */
  hooks?: readonly ManifestHook[];
  /** The name of each job in the code. */
  jobs?: readonly string[];
  /** The role of the plugin, with its grants. It is checked with the access rules of the app (RFC 22 rules 17 to 19). */
  runsAs?: unknown;
  /** For an edge: the addresses that it answers, such as "/api/ping" (RFC 36 rule 24). */
  answers?: readonly string[];
  /** What the plugin takes. It is checked before the values are (RFC 10). */
  settings?: unknown;
}

/** So a review of the lock file sees where a plugin joins in, and what it does there (RFC 23 rule 19). */
export type ManifestHook = Pick<HookDefinition, "id" | "on" | "at"> & HookEffects;

/** Helps an author to write the code of a plugin. It checks nothing. */
export function definePlugin(code: PluginCode): PluginCode {
  return code;
}

export type ManifestRead =
  | { ok: true; content: unknown; folder: string }
  | { ok: false; reason: "package_not_found" | "no_manifest" | "not_json" | "name_twice"; mistake?: JsonMistake };
