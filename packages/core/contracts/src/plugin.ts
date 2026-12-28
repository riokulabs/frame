// A plugin as its author writes it: the code and the manifest.

import type { HookDefinition, HookEffects } from "./actions/actions.ts";
import type { AuthProvider } from "./auth-provider.ts";
import type { Capabilities, CapabilityName, PluginContext, Service } from "./capabilities.ts";
import type { Described, Description } from "./described.ts";
import type { EdgeAnswer, EdgeContext, EdgeRequest } from "./edge.ts";
import type { JsonMistake } from "./json-text.ts";
import type { Contribution } from "./plugin-kinds.ts";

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
  /** All that it brings, in any order: what `defineAction`, `defineHook`, `job`, `on`, `route`, `service` and `singleton` give. */
  contributes?: readonly Contribution[];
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
  /** The range of versions of the framework for which it is made, such as "^1.2". It has to end. */
  framework: string;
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
  /** Each event that something in the code follows, once. */
  follows?: readonly string[];
  /** Each route in the code, with who may call it and what it may do. */
  routes?: readonly ManifestRoute[];
  /** The name of each service in the code. */
  services?: readonly string[];
  /** The name of all that is made once. */
  singletons?: readonly string[];
  /** The role of the plugin, with its grants. It is checked with the access rules of the app (RFC 22 rules 17 to 19). */
  runsAs?: unknown;
  /** For an edge: the addresses that it answers, such as "/api/ping" (RFC 36 rule 24). */
  answers?: readonly string[];
  /** What the plugin takes. It is checked before the values are (RFC 10). */
  settings?: unknown;
}

/** So a review of the lock file sees where a plugin joins in, and what it does there (RFC 23 rule 19). */
export type ManifestHook = Pick<HookDefinition, "id" | "on" | "at"> & HookEffects;

/** `name` has the method and the address, such as "GET /surveys/:id". */
export interface ManifestRoute extends HookEffects {
  readonly name: string;
  /** Absent: only members of the workspace. */
  readonly from?: "anyone" | "signed";
  /** An open one that hears who is signed in. */
  readonly who?: "optional";
  /** The role of the plugin, if the route reads with it in place of the rights of its caller. */
  readonly runsAs?: string;
}

/** Helps an author to write the code of a plugin. It checks nothing. */
export function definePlugin(code: PluginCode): PluginCode {
  return code;
}

export type ManifestRead =
  | { ok: true; content: unknown; folder: string }
  | { ok: false; reason: "package_not_found" | "no_manifest" | "not_json" | "name_twice"; mistake?: JsonMistake };
