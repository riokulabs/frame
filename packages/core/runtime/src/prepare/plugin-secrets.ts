// The secrets of signed routes that plugins bring. Each is a setting of the same plugin, and its manifest says that it is one.
import type { FoundSecret, LoadedApp, PluginManifest, Secret } from "@unpublished/contracts";
import type { ReadApp } from "@unpublished/kernel";
import { secretKey, secretNamedBy, settingNamedBy } from "@unpublished/routes";
import { routesIn } from "./entries.ts";

const own = (value: unknown, name: string): unknown => Object.getOwnPropertyDescriptor(Object(value), name)?.value;
const isMarked = ({ settings }: PluginManifest, name: string) =>
  own(own(own(settings, "properties"), name), "secret") === true;

/**
 * By their keys. `areRead` is false for an app that is only checked. Then a setting without a value is no problem, and does
 * not stand here.
 */
export function secretsOfPlugins(
  read: ReadApp,
  app: LoadedApp,
  areRead: boolean,
): readonly (readonly [key: string, FoundSecret])[] {
  const manifests = new Map(read.plugins.map(({ name, manifest }) => [name, manifest]));
  return app.plugins.flatMap(({ name, key, entries }) =>
    routesIn(entries).flatMap(({ definition }): (readonly [string, FoundSecret])[] => {
      const named = secretNamedBy(definition);
      const setting = named && settingNamedBy(named);
      const manifest = manifests.get(name);
      if (named === undefined || setting === undefined || manifest === undefined) {
        return [];
      }
      const place = secretKey(key, named);
      if (!isMarked(manifest, setting)) {
        const reason = 'the manifest of the plugin has no such setting with "secret": true';
        return [[place, { ok: false, reason, fix: 'add it to "settings" in plugin.manifest.json.' }]];
      }
      const secret = app.contextOf(name).settings.get<Secret | undefined>(setting);
      if (secret !== undefined) {
        return [[place, { ok: true, secret }]];
      }
      const fix = 'give the setting a value, such as "env:STRIPE_SECRET", under "settings" in app.config.json.';
      return areRead ? [[place, { ok: false, reason: "this setting has no value", fix }]] : [];
    }),
  );
}
