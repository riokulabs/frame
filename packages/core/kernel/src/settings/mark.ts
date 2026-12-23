// A short text with which the settings of two servers can be compared (RFC 10 rules 38 and 39).
import { createHash } from "node:crypto";
import { isSecret } from "./secret.ts";

const digits = 12;

export interface PluginValues {
  key: string;
  /** Each setting that has a value. */
  values: ReadonlyMap<string, { value: unknown }>;
}

const byName = ([a]: readonly [string, unknown], [b]: readonly [string, unknown]) => (a < b ? -1 : 1);

export function markOf(plugins: readonly PluginValues[]): string {
  const list = plugins
    .map(({ key, values }) => [key, [...values].sort(byName)] as const)
    .sort(byName)
    .flatMap(([key, values]) => values.map(([name, { value }]) => [key, name, isSecret(value) ? true : value]));
  return createHash("sha256").update(JSON.stringify(list)).digest("hex").slice(0, digits);
}
