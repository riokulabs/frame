// Whether a text holds a secret of the app, so that nothing that writes a report gets the secrets (RFC 11 rules 44 and 45).
import type { PluginManifest, Secret, Settings } from "@unpublished/contracts";
import { checkStatement, coreWith, type Statement } from "../settings/settings.ts";

export type HoldsSecret = (text: string) => boolean;

/** Of the app that this process loaded last. For an error that comes before anybody has the app. */
let latest: HoldsSecret | undefined = () => false;
/** Nothing while an app is loaded whose settings were not read, or have a mistake: then nobody knows its secrets. */
export const knownSecrets = (): HoldsSecret | undefined => latest;
/** Why they are not known, and what a person does to see the text. */
const reasons = {
  "not known": "correct the settings to see it.",
  "not read": "start the app to see it.",
};
let reason: keyof typeof reasons = "not known";
/** Instead of the text of an error while they are not known. */
export const secretsUnknown = (fix: string) => ({
  message: `The text of the error is left out, because the secrets of the app are ${reason}.`,
  fix: `${reasons[reason]} Then: ${fix}`,
});
/** "not read" is for an app that is loaded without anything from outside. */
export const forgetSecrets = (why: keyof typeof reasons = "not known"): void => {
  latest = undefined;
  reason = why;
};

/**
 * `settings` has every plugin in `plugins`, by its name. `core` has those of the framework itself. `add` is for a secret that
 * the code of the app names, which is loaded later.
 */
export function secretsOf(
  plugins: readonly { name: string; manifest: PluginManifest }[],
  { settings, core }: { settings: ReadonlyMap<string, Settings>; core: Settings },
): { readonly holdsSecret: HoldsSecret; readonly add: (secret: Secret) => void } {
  const secrets = [
    ...secretsIn(coreWith().properties, core),
    ...plugins.flatMap(({ name, manifest }) => {
      const outcome = checkStatement(name, manifest.settings);
      return outcome.ok ? secretsIn(outcome.statement.properties, settings.get(name)) : [];
    }),
  ];
  const holdsSecret: HoldsSecret = (text) => secrets.some((secret) => text.includes(secret));
  latest = holdsSecret;
  return { holdsSecret, add: (secret) => secrets.push(secret.reveal()) };
}

const secretsIn = (properties: Statement["properties"], settings: Settings | undefined): string[] =>
  Object.entries(properties)
    .filter(([, { secret }]) => secret === true)
    .map(([setting]) => settings?.get<Secret | undefined>(setting)?.reveal())
    .filter((text) => text !== undefined);
