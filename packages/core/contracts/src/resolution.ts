// What the resolver gives (RFC 8).

export interface Resolution {
  capabilities: { name: string; provider: string; version: string }[];
  needs: { capability: string; plugin: string; range: string }[];
}
export type ResolveCode =
  | "plugin.not_installed"
  | "plugin.wrong_framework"
  | "plugin.invalid_manifest"
  | "plugin.invalid_choice"
  | "plugin.missing_capability"
  | "plugin.several_providers"
  | "plugin.not_chosen"
  | "plugin.incompatible_capability"
  | "plugin.circular_need";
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
  /** Each needs this capability from the next, and the last from the first (RFC 11 rule 4). */
  circle?: { plugin: string; capability: string }[];
  message: string;
  where: string[];
  fix: string;
}
export type ResolveOutcome = { ok: true; resolution: Resolution } | { ok: false; problems: ResolveProblem[] };
