// What the resolver gives (RFC 8).

export interface Resolution {
  capabilities: { name: string; provider: string; version: string }[];
  needs: { capability: string; plugin: string; range: string }[];
}
export type ResolveCode =
  | "plugin.invalid_manifest"
  | "plugin.invalid_choice"
  | "plugin.missing_capability"
  | "plugin.several_providers"
  | "plugin.incompatible_capability";
export interface ResolveProblem {
  code: ResolveCode;
  /** This one, or `plugin` (rule 29). */
  capability?: string;
  plugin?: string;
  chosen?: string;
  providers: { plugin: string; version: string; misfits: string[] }[];
  needs: { plugin: string; range: string }[];
  invalid: { plugin: string; field: "provides" | "requires"; value: unknown }[];
  solvedBy: string[];
  message: string;
  where: string[];
  fix: string;
}
export type ResolveOutcome = { ok: true; resolution: Resolution } | { ok: false; problems: ResolveProblem[] };
