// The problems of a configuration, written out as an app developer reads them.
import type { LoadProblem } from "@unpublished/contracts";
import { type ConfigRead, checkConfig } from "../../src/load/read-config.ts";

export const read = (text: string) => checkConfig(new TextEncoder().encode(text), "/srv/app/app.config.json");
export const wrong = (place: string, message: string, fix: string): LoadProblem => ({
  code: "app.invalid_config",
  plugins: [],
  message,
  where: [place === "" ? "app.config.json" : `app.config.json: ${place}`],
  fix,
});
export const failed = (...problems: LoadProblem[]): ConfigRead => ({ ok: false, problems });
export const notLoaded = (where: string, message: string, fix: string): ConfigRead =>
  failed({ code: "app.config_not_loaded", plugins: [], message, where: [where], fix });

export const noApp = wrong("app", 'The configuration has no "app".', "add it: a text of 1 to 100 characters.");
export const noPlugins = wrong(
  "plugins",
  'The configuration has no "plugins".',
  "add it: a list of the names of packages. It may be empty.",
);
export const badApp = (is: string) =>
  wrong("app", `A text of 1 to 100 characters belongs here. This is ${is}.`, "write the app's name.");
export const badPlugins = (is: string) =>
  wrong("plugins", `A list of the names of packages belongs here. This is ${is}.`, 'write a list, such as ["mail-a"].');
export const badProviders = (is: string) =>
  wrong(
    "providers",
    `An object with the names of packages belongs here. This is ${is}.`,
    'write an object, such as { "comm.notify": "mail-a" }.',
  );
export const badSettings = (is: string) =>
  wrong(
    "settings",
    `An object with the settings of each plugin belongs here. This is ${is}.`,
    'write an object, such as { "mail-a": { "port": 587 } }.',
  );
export const badSchema = (is: string) =>
  wrong("$schema", `A text belongs here. This is ${is}.`, "write the path of the JSON Schema, or take it out.");
export const badPackage = (place: string, is = "another text") =>
  wrong(
    place,
    `The name of a package belongs here. This is ${is}.`,
    'write the name under which the package is installed, such as "mail-a". Paths, addresses and modules of Node.js are none.',
  );
export const repeated = (place: string, name = `"${place}"`) =>
  wrong(place, `${name} stands more than once in the same object.`, "keep one of them.");
export const unknown = (place: string, suggestion?: string, name = `"${place}"`) =>
  wrong(
    place,
    `${name} is no name in an app's configuration.`,
    suggestion === undefined
      ? 'take it out. The names are "app", "plugins", "providers", "settings", "mayWrite", "mayUse", "mayHear", "mayHold", "mayOpen" and "$schema".'
      : `write "${suggestion}", or take it out.`,
  );
export const forbidden = (name: string) =>
  wrong(`providers["${name}"]`, `"${name}" cannot be the name of a capability.`, "take it out.");
