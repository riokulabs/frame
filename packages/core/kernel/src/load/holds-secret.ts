// Whether a text holds a secret of the app, so that nothing that writes a report gets the secrets (RFC 11 rules 44 and 45).
import type { PluginManifest, Secret, Settings } from "@unpublished/contracts";
import { checkStatement, coreWith, type Statement } from "../settings/settings.ts";

export type HoldsSecret = (text: string) => boolean;

/** Of the app that this process loaded last. For an error that comes before anybody has the app. */
let latest: HoldsSecret = () => false;
export const holdsKnownSecret: HoldsSecret = (text) => latest(text);

/** `settings` has every plugin in `plugins`, by its name. `core` has those of the framework itself. */
export function secretsOf(
  plugins: readonly { name: string; manifest: PluginManifest }[],
  { settings, core }: { settings: ReadonlyMap<string, Settings>; core: Settings },
): HoldsSecret {
  const secrets = [
    ...secretsIn(coreWith().properties, core),
    ...plugins.flatMap(({ name, manifest }) => {
      const outcome = checkStatement(name, manifest.settings);
      return outcome.ok ? secretsIn(outcome.statement.properties, settings.get(name)) : [];
    }),
  ];
  latest = (text) => secrets.some((secret) => text.includes(secret));
  return latest;
}

const secretsIn = (properties: Statement["properties"], settings: Settings | undefined): string[] =>
  Object.entries(properties)
    .filter(([, { secret }]) => secret === true)
    .map(([setting]) => settings?.get<Secret | undefined>(setting)?.reveal())
    .filter((text) => text !== undefined);
