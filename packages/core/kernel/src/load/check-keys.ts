// The keys of plugins, the paths of their code, and the form of what they say that they bring, before any of that code runs
// (RFC 9 rules 19 to 23, RFC 20 rule 20, RFC 23 rule 19).
import { type LoadProblem, safeText, safeValue } from "@unpublished/contracts";
import { isPlainObject } from "./plugin-entries.ts";

export interface PluginToCheck {
  /** The name of its package. */
  name: string;
  manifest: Readonly<Record<string, unknown>>;
}

const keyForm = /^[a-z][a-z0-9-]{0,63}$/;
const reservedKeys: readonly unknown[] = ["sys", "core", "app"];
// No name is "." or "..": the first lookahead stands before each name.
const moduleForm = /^\.(?:\/(?!\.{1,2}(?:\/|$))[a-zA-Z0-9._+@-]+)+(?<=\.(?:js|mjs|ts))$/;

export const ownEntry = (manifest: PluginToCheck["manifest"], name: string): unknown =>
  Object.hasOwn(manifest, name) ? manifest[name] : undefined;

const matches = (form: RegExp, value: unknown): value is string => typeof value === "string" && form.test(value);

/** RFC 9 rule 22. */
export const isModulePath = (value: unknown): value is string => matches(moduleForm, value);

export const invalid = (plugin: string, place: string, message: string, fix: string): LoadProblem => ({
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
  const fix =
    "a key starts with a letter from a to z and goes on with these, digits and hyphens, 64 characters at most.";
  return invalid(plugin, "key", message, fix);
}

function checkModule(plugin: string, path: unknown): LoadProblem | undefined {
  if (isModulePath(path)) {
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

/** The names of the actions, or of another kind that says nothing more. */
function checkNames(
  plugin: string,
  field: "actions" | "follows" | "jobs" | "services" | "singletons",
  names: unknown,
): LoadProblem[] {
  const one = field === "follows" ? "event" : field.slice(0, -1);
  const refuse = (place: string, message: string) =>
    invalid(plugin, place, message, `"${field}" is a list with the name of each ${one}, none twice.`);
  if (names === undefined) {
    return [];
  }
  if (!Array.isArray(names)) {
    return [refuse(field, `has the ${field} ${safeValue(names)}, which are no list.`)];
  }
  const seen = new Set<unknown>();
  return names.flatMap((name: unknown, index) => {
    const place = `${field}[${index}]`;
    if (typeof name !== "string") {
      return [refuse(place, `has the ${one} ${safeValue(name)}, which is no name.`)];
    }
    const isSecond = seen.has(name);
    seen.add(name);
    return isSecond ? [refuse(place, `names the ${one} ${safeText(name)} more than once.`)] : [];
  });
}

const isText = (value: unknown): value is string => typeof value === "string";
const isListOfTexts = (value: unknown): boolean => Array.isArray(value) && value.every(isText);
const isPlace = (value: unknown): boolean => value === "before" || value === "inside" || value === "change";
type Fits = (value: unknown) => boolean;
/** What stands in the manifest as an object, such as a hook. */
interface Stated {
  readonly field: "hooks" | "routes";
  /** What tells it from others in this list. */
  readonly namedBy: string;
  readonly needed: ReadonlyMap<string, Fits>;
  readonly others: ReadonlyMap<string, Fits>;
  readonly fix: string;
}
const effects: readonly (readonly [string, Fits])[] = [
  ["writes", isListOfTexts],
  ["calls", isListOfTexts],
  ["emits", isListOfTexts],
];
const statedHooks: Stated = {
  field: "hooks",
  namedBy: "id",
  needed: new Map([
    ["id", isText],
    ["on", isText],
    ["at", isPlace],
  ]),
  others: new Map(effects),
  fix:
    '"hooks" is a list with an object for each hook, none twice. It has the texts "id" and "on", "at" with "before", ' +
    '"inside" or "change", and the lists "writes", "calls" and "emits" if the code has them.',
};
const statedRoutes: Stated = {
  field: "routes",
  namedBy: "name",
  needed: new Map([["name", isText]]),
  others: new Map([
    ["from", (value) => value === "anyone" || value === "signed"],
    ["who", (value) => value === "optional"],
    ["runsAs", isText],
    ["action", isText],
    ...effects,
  ]),
  fix:
    '"routes" is a list with an object for each route, none twice. It has the text "name", such as "GET /surveys/:id", ' +
    'and "from", "who", "runsAs", "action", "writes", "calls" and "emits" if the code has them.',
};

/** The form alone. The comparison with the code shows whether it is true, and the start whether it is right. */
function checkStated(plugin: string, { field, namedBy, needed, others, fix }: Stated, list: unknown): LoadProblem[] {
  const one = field.slice(0, -1);
  const refuse = (place: string, message: string) => invalid(plugin, place, message, fix);
  if (list === undefined) {
    return [];
  }
  if (!Array.isArray(list)) {
    return [refuse(field, `has the ${field} ${safeValue(list)}, which are no list.`)];
  }
  const seen = new Set<unknown>();
  return list.flatMap((stated: unknown, index) => {
    const place = `${field}[${index}]`;
    if (!isPlainObject(stated)) {
      return [refuse(place, `has the ${one} ${safeValue(stated)}, which is no object.`)];
    }
    const name = ownEntry(stated, namedBy);
    const isSecond = isText(name) && seen.has(name);
    seen.add(name);
    const wrong = [...needed, ...others].flatMap(([part, fits]) => {
      const value = ownEntry(stated, part);
      if (value === undefined) {
        return needed.has(part) ? [refuse(`${place}.${part}`, `has a ${one} without "${part}".`)] : [];
      }
      return fits(value) ? [] : [refuse(`${place}.${part}`, `has a ${one} whose "${part}" is ${safeValue(value)}.`)];
    });
    const unknown = Object.keys(stated).filter((part) => !needed.has(part) && !others.has(part));
    return [
      ...(isSecond ? [refuse(`${place}.${namedBy}`, `names the ${one} ${safeText(name)} more than once.`)] : []),
      ...wrong,
      ...unknown.map((part) =>
        refuse(place, `has a ${one} with ${safeValue(part)}, which the manifest does not name.`),
      ),
    ];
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
        wrongLists: [
          ...checkNames(name, "actions", ownEntry(manifest, "actions")),
          ...[statedHooks, statedRoutes].flatMap((one) => checkStated(name, one, ownEntry(manifest, one.field))),
          ...(["follows", "jobs", "services", "singletons"] as const).flatMap((field) =>
            checkNames(name, field, ownEntry(manifest, field)),
          ),
        ],
      };
    })
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  const usable = checked.filter(({ wrongKey }) => wrongKey === undefined);
  return checked.flatMap(({ name, key, wrongKey, wrongModule, wrongLists }) => {
    const owners = usable.filter((other) => other.key === key).map((other) => other.name);
    const shared = owners.length > 1 && owners[0] === name ? duplicate(String(key), owners) : undefined;
    return [wrongKey, shared, wrongModule, ...wrongLists].filter((problem) => problem !== undefined);
  });
}
