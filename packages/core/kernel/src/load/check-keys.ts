// The keys of plugins, the paths of their code and the names of their actions, before any of that code runs (RFC 9
// rules 19 to 23, RFC 20 rule 20).
import { type LoadProblem, safeText, safeValue } from "@unpublished/contracts";

export interface PluginToCheck {
  /** The name of its package. */
  name: string;
  manifest: Readonly<Record<string, unknown>>;
}

const keyForm = /^[a-z][a-z0-9-]*$/;
const reservedKeys: readonly unknown[] = ["sys", "core", "app"];
// No name is "." or "..": the first lookahead stands before each name.
const moduleForm = /^\.(?:\/(?!\.{1,2}(?:\/|$))[a-zA-Z0-9._+@-]+)+(?<=\.(?:js|mjs|ts))$/;

const ownEntry = (manifest: PluginToCheck["manifest"], name: string): unknown =>
  Object.hasOwn(manifest, name) ? manifest[name] : undefined;

const matches = (form: RegExp, value: unknown): value is string => typeof value === "string" && form.test(value);

const invalid = (plugin: string, place: string, message: string, fix: string): LoadProblem => ({
  code: "plugin.invalid_manifest",
  plugins: [plugin],
  message: `The manifest of ${safeText(plugin)} ${message}`,
  where: [`${safeText(plugin)}: ${place}`],
  fix: `tell the author of ${safeText(plugin)}: ${fix}`,
});

function checkKey(plugin: string, key: unknown): LoadProblem | undefined {
  if (reservedKeys.includes(key)) {
    const message = `has the key ${safeValue(key)}, which belongs to the framework or to the app.`;
    return invalid(plugin, "key", message, "the plugin needs a key of its own.");
  }
  if (matches(keyForm, key)) {
    return undefined;
  }
  const message = key === undefined ? "has no key." : `has the key ${safeValue(key)}, which cannot be one.`;
  const fix = "a key starts with a letter from a to z and goes on with these, digits and hyphens.";
  return invalid(plugin, "key", message, fix);
}

function checkModule(plugin: string, path: unknown): LoadProblem | undefined {
  if (matches(moduleForm, path)) {
    return undefined;
  }
  const message =
    path === undefined
      ? "does not say where its code is."
      : `has the module ${safeValue(path)}, which is no path of its code.`;
  const fix =
    '"module" is "./" and the path of the code below the plugin\'s folder. Its names have only letters from a to z, ' +
    "digits and . _ - + @, and the last one ends in .js, .mjs or .ts.";
  return invalid(plugin, "module", message, fix);
}

function checkActions(plugin: string, actions: unknown): LoadProblem[] {
  const refuse = (place: string, message: string) =>
    invalid(plugin, place, message, '"actions" is a list with the name of each action, none twice.');
  if (actions === undefined) {
    return [];
  }
  if (!Array.isArray(actions)) {
    return [refuse("actions", `has the actions ${safeValue(actions)}, which are no list.`)];
  }
  const seen = new Set<unknown>();
  return actions.flatMap((name: unknown, index) => {
    const place = `actions[${index}]`;
    if (typeof name !== "string") {
      return [refuse(place, `has the action ${safeValue(name)}, which is no name.`)];
    }
    const isSecond = seen.has(name);
    seen.add(name);
    return isSecond ? [refuse(place, `names the action ${safeText(name)} more than once.`)] : [];
  });
}

const duplicate = (key: string, plugins: string[]): LoadProblem => ({
  code: "plugin.duplicate_key",
  plugins,
  message: `${plugins.length} plugins have the key ${safeText(key)}: ${plugins.map(safeText).join(", ")}.`,
  where: plugins.map((plugin) => `${safeText(plugin)}: key`),
  fix: "disable all of them but one.",
});

/** Every problem, by the package's name and then by rule. Each name of a package stands once in `plugins`. */
export function checkKeys(plugins: readonly PluginToCheck[]): LoadProblem[] {
  const checked = plugins
    .map(({ name, manifest }) => {
      const key = ownEntry(manifest, "key");
      return {
        ...{ name, key, wrongKey: checkKey(name, key), wrongModule: checkModule(name, ownEntry(manifest, "module")) },
        wrongActions: checkActions(name, ownEntry(manifest, "actions")),
      };
    })
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  const usable = checked.filter(({ wrongKey }) => wrongKey === undefined);
  return checked.flatMap(({ name, key, wrongKey, wrongModule, wrongActions }) => {
    const owners = usable.filter((other) => other.key === key).map((other) => other.name);
    const shared = owners.length > 1 && owners[0] === name ? duplicate(String(key), owners) : undefined;
    return [wrongKey, shared, wrongModule, ...wrongActions].filter((problem) => problem !== undefined);
  });
}
