// The code of a plugin against its manifest, once the code is loaded (RFC 9 rules 35 to 39, RFC 20 rule 21, RFC 23
// rule 19, RFC 36 rule 25).
import { type LoadProblem, type PluginManifest, safeText, safeValue, someText } from "@unpublished/contracts";
import { quoted } from "../shown.ts";

export interface PluginToCompare {
  /** The name of its package. */
  name: string;
  code: object;
  /** Its `actions` and `hooks`, if any, have the form that `checkKeys` asks for. */
  manifest: object;
}

/**
 * `repair` is what the author has to do. Most plugins are first written by whoever writes the app. With `fix`, that is
 * the whole text. `given` is what the texts show, as the plugin has it.
 */
type Report = (
  place: string,
  message: string,
  repair: string | { readonly fix: string },
  given: readonly unknown[],
) => LoadProblem;

const secretText = "The text of the problem is left out, because it contains a secret.";

const manifestFile = "plugin.manifest.json";

/** What only a plugin with `answers` in its manifest has. */
const edgeFields = ["answer", "describe"];
const codeFields = [...edgeFields, "actions", "hooks", "key", "provides", "requires", "services", "start", "stop"];
const manifestFields = [
  "actions",
  "answers",
  "extends",
  "format",
  "hooks",
  "key",
  "module",
  "provides",
  "requires",
  "runsAs",
  "schema",
  "settings",
];

/** Stands for an entry whose getter throws. */
const unreadable = Symbol("unreadable");

/** Reading what a plugin gives can run its code, in a getter or a proxy. That may not end the comparison. */
function attempt<T>(read: () => T, otherwise: T): T {
  try {
    return read();
  } catch {
    return otherwise;
  }
}

/** Such as `{}`. No list and no instance of a class. */
export function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const prototype = attempt<unknown>(() => Object.getPrototypeOf(value), unreadable);
  return prototype === Object.prototype || prototype === null;
}

/** The entries that count: its own, and none with the value undefined. */
export function entriesOf(value: unknown): Map<string, unknown> {
  if (!isPlainObject(value)) {
    return new Map();
  }
  const names = attempt(() => Object.keys(value), []);
  const entries = names.map((name) => [name, attempt<unknown>(() => value[name], unreadable)] as const);
  return new Map(entries.filter(([, entry]) => entry !== undefined));
}

const inOrder = (names: Iterable<string>): string[] => [...new Set(names)].sort((a, b) => (a < b ? -1 : 1));

const placeOf = (field: string, name: string): string => `${field}[${quoted(name)}]`;

/** What to write where, when only one side has a text for this name. */
function repairOf({ field, name }: Entry, code: unknown, manifest: unknown): string | undefined {
  if (name === undefined) {
    return undefined;
  }
  const add = (value: string) => `add ${quoted(name)}: ${quoted(value)} to "${field}"`;
  if (manifest === undefined && typeof code === "string") {
    return `${add(code)} in ${manifestFile}, or take it out of its code`;
  }
  return code === undefined && typeof manifest === "string"
    ? `${add(manifest)} in its code, or take it out of ${manifestFile}`
    : undefined;
}

interface Entry {
  field: string;
  /** Absent for the whole field. */
  name?: string;
}

/** Rule 35 for one value, or for a whole field when a side has no object there. */
function difference(entry: Entry, code: unknown, manifest: unknown, plugin: string, report: Report): LoadProblem[] {
  if (code === manifest) {
    return [];
  }
  const place = entry.name === undefined ? entry.field : placeOf(entry.field, entry.name);
  const texts = [code, manifest].every(
    (value) => value === undefined || value === unreadable || typeof value === "string",
  );
  const show = (value: unknown): string => {
    if (value === undefined) {
      return "nothing";
    }
    if (value === unreadable) {
      return "a value that cannot be read";
    }
    return texts ? safeText(String(value)) : safeValue(value);
  };
  const message = `The code of ${plugin} has ${show(code)} at ${place}, and its manifest has ${show(manifest)}.`;
  const same = `write the same at ${place} in its code and in ${manifestFile}`;
  return [report(place, message, repairOf(entry, code, manifest) ?? same, [entry.name, code, manifest])];
}

function differences(code: object, manifest: object, plugin: string, report: Report): LoadProblem[] {
  const [ofCode, ofManifest] = [entriesOf(code), entriesOf(manifest)];
  const compare = (entry: Entry, ours: unknown, theirs: unknown) => difference(entry, ours, theirs, plugin, report);
  const whole: LoadProblem[] = compare({ field: "key" }, ofCode.get("key"), ofManifest.get("key"));
  const named: { name: string; problems: LoadProblem[] }[] = [];
  for (const field of ["provides", "requires"]) {
    const [ours, theirs] = [ofCode.get(field), ofManifest.get(field)];
    if (![ours, theirs].every((value) => value === undefined || isPlainObject(value))) {
      whole.push(...compare({ field }, ours, theirs));
      continue;
    }
    const [inCode, inManifest] = [entriesOf(ours), entriesOf(theirs)];
    for (const name of new Set([...inCode.keys(), ...inManifest.keys()])) {
      named.push({ name, problems: compare({ field, name }, inCode.get(name), inManifest.get(name)) });
    }
  }
  named.sort((a, b) => (a.name === b.name ? 0 : a.name < b.name ? -1 : 1));
  return [...whole, ...named.flatMap(({ problems }) => problems)];
}

/** RFC 8 rule 50. */
const isUsable = (service: unknown): boolean =>
  [...entriesOf(service).values()].some((entry) => typeof entry === "function");

function checkServices(code: object, manifest: object, plugin: string, report: Report): LoadProblem[] {
  const services = entriesOf(entriesOf(code).get("services"));
  const provided = entriesOf(entriesOf(manifest).get("provides"));
  const extra = inOrder(services.keys()).filter((name) => !provided.has(name));
  const unusable = inOrder(provided.keys()).filter((name) => !isUsable(services.get(name)));
  return [
    ...extra.map((name) => {
      const message = `The code of ${plugin} has a service for ${safeText(name)}, and its manifest does not provide this capability.`;
      const repair = `add ${quoted(name)}: "<version>" to "provides" in ${manifestFile} and in its code, or take the service out`;
      return report(placeOf("services", name), message, repair, [name]);
    }),
    ...unusable.map((name) => {
      const found = services.has(name)
        ? "the service in its code is no plain object with methods"
        : "its code has no service for it";
      const message = `The manifest of ${plugin} provides ${safeText(name)}, but ${found}.`;
      const repair = `write the service in its code as a plain object with its methods, no instance of a class, or take ${quoted(name)} out of "provides"`;
      return report(placeOf("provides", name), message, repair, [name]);
    }),
  ];
}

function checkFields(code: object, manifest: object, plugin: string, report: Report): LoadProblem[] {
  const inCode = inOrder(entriesOf(code).keys()).filter((field) => !codeFields.includes(field));
  const inManifest = inOrder(entriesOf(manifest).keys()).filter(
    (field) => !(manifestFields.includes(field) || inCode.includes(field)),
  );
  return [
    ...inCode.map((name) => {
      const field = safeText(name);
      const message = `The code of ${plugin} has the field ${field}, which no plugin has. It would have no effect.`;
      return report(field, message, `take ${field} out of its code`, [name]);
    }),
    ...inManifest.map((name) => {
      const field = safeText(name);
      const message = `The manifest of ${plugin} has the field ${field}, which this version of the framework does not know.`;
      const fix = `use a version of the framework that knows the field, or, if the plugin is yours, take ${field} out of ${manifestFile}. Otherwise tell its author.`;
      return report(field, message, { fix }, [name]);
    }),
  ];
}

/** An entry of its own, without running a getter. */
const storedValue = (holder: object, name: string | number): unknown =>
  attempt<unknown>(() => Object.getOwnPropertyDescriptor(holder, name)?.value, undefined);

/** What stands in a list, or nothing for what is no list. */
export function storedList(list: unknown): unknown[] {
  if (!attempt(() => Array.isArray(list), false)) {
    return [];
  }
  const stored = list as readonly unknown[];
  return Array.from({ length: attempt(() => stored.length, 0) }, (_, index) => storedValue(stored, index));
}

/** By the names that can be read. The start refuses a definition without one (RFC 20 rule 22). */
function definitionsIn(code: object, field: "actions" | "hooks", name: "name" | "id"): Map<string, object> {
  const definitions = storedList(entriesOf(code).get(field)).filter(isPlainObject);
  return new Map(
    definitions.flatMap((definition): [string, object][] => {
      const own = storedValue(definition, name);
      return typeof own === "string" ? [[own, definition]] : [];
    }),
  );
}

/** An action or a hook that only the code has, or only the manifest. */
function onOneSide({ field, name }: Required<Entry>, isInCode: boolean, plugin: string, report: Report): LoadProblem {
  const what = field === "hooks" ? "hook" : "action";
  const repair = isInCode
    ? `add ${quoted(name)} to "${field}" in ${manifestFile}, or take it out of its code`
    : `take ${quoted(name)} out of "${field}" in ${manifestFile}, or add the ${what} to its code`;
  const message = isInCode
    ? `The code of ${plugin} has the ${what} ${safeText(name)}, and its manifest does not name it.`
    : `The manifest of ${plugin} names the ${what} ${safeText(name)}, and its code does not have it.`;
  return report(placeOf(field, name), message, repair, [name]);
}

function checkActions(code: object, manifest: object, plugin: string, report: Report): LoadProblem[] {
  const inCode = definitionsIn(code, "actions", "name");
  const inManifest = new Set((manifest as Partial<PluginManifest>).actions);
  const inOne = [...inCode.keys(), ...inManifest].filter((name) => !(inCode.has(name) && inManifest.has(name)));
  return inOrder(inOne).map((name) => onOneSide({ field: "actions", name }, inCode.has(name), plugin, report));
}

/** `answers` and the function `answer` belong together. `describe` tells more about them, and may be absent. */
function checkAnswer(code: object, manifest: object, plugin: string, report: Report): LoadProblem[] {
  const inCode = entriesOf(code);
  const hasAnswers = entriesOf(manifest).has("answers");
  return edgeFields.flatMap((name) => {
    const found = inCode.get(name);
    if (found === undefined ? !(hasAnswers && name === "answer") : hasAnswers && typeof found === "function") {
      return [];
    }
    const message = hasAnswers
      ? `The manifest of ${plugin} names addresses in "answers", but its code has no function "${name}".`
      : `The code of ${plugin} has "${name}", and its manifest names no address in "answers".`;
    const repair = hasAnswers
      ? `write "${name}" in its code as a function, or take "answers" out`
      : `add "answers" to ${manifestFile}, or take "${name}" out of its code`;
    return report(name, message, repair, []);
  });
}

/** The texts of a list as one, each once, or nothing for an empty list. */
function textsIn(list: unknown): string | undefined {
  const texts = inOrder(storedList(list).filter((text) => typeof text === "string"));
  return texts.length === 0 ? undefined : texts.join(", ");
}

/** The same hooks in any order, each on the same thing, at the same place and with the same effects. */
function checkHooks(code: object, manifest: object, plugin: string, report: Report): LoadProblem[] {
  const inCode = definitionsIn(code, "hooks", "id");
  const inManifest = definitionsIn(manifest, "hooks", "id");
  return inOrder([...inCode.keys(), ...inManifest.keys()]).flatMap((name) => {
    const [ours, theirs] = [inCode.get(name), inManifest.get(name)];
    if (ours === undefined || theirs === undefined) {
      return [onOneSide({ field: "hooks", name }, ours !== undefined, plugin, report)];
    }
    const ofHook: Report = (place, message, repair, given) => report(place, message, repair, [name, ...given]);
    const compare = (entry: string, read: (value: unknown) => unknown) => {
      const place = { field: `${placeOf("hooks", name)}.${entry}` };
      return difference(place, read(storedValue(ours, entry)), read(storedValue(theirs, entry)), plugin, ofHook);
    };
    return [
      ...["on", "at"].flatMap((entry) => compare(entry, (value) => value)),
      ...["writes", "calls", "emits"].flatMap((entry) => compare(entry, textsIn)),
    ];
  });
}

/**
 * Every difference, by rule and then by name. It never throws, whatever the code holds. Those that would show a secret
 * are one problem without its text (RFC 11 rule 44).
 */
export function comparePlugin(
  { name, code, manifest }: PluginToCompare,
  holdsSecret: (text: string) => boolean,
): LoadProblem[] {
  const plugin = safeText(name);
  const ifYours = (repair: string) => `if the plugin is yours, ${repair}. Otherwise tell its author.`;
  const problem = (where: string, message: string, fix: string): LoadProblem => ({
    ...{ code: "plugin.manifest_mismatch", plugins: [name], message, where: [where], fix },
  });
  const leftOut = problem(plugin, secretText, ifYours("take the secret out of it. Then the problem is shown"));
  const report: Report = (place, message, repair, given) =>
    // Before anything is cut: half a secret would not be found.
    someText(given, holdsSecret)
      ? leftOut
      : problem(`${plugin}: ${place}`, message, typeof repair === "string" ? ifYours(repair) : repair.fix);
  const found = [differences, checkServices, checkFields, checkActions, checkHooks, checkAnswer].flatMap((check) =>
    check(code, manifest, plugin, report),
  );
  return [...new Set(found)];
}
