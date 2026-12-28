// The code of a plugin against its manifest, once the code is loaded (RFC 9 rules 35 to 39, RFC 20 rule 21, RFC 23
// rule 19, RFC 36 rule 25).
import { type LoadProblem, type PluginKind, pluginKinds, safeText, safeValue, someText } from "@unpublished/contracts";
import type { ExportedValue } from "../registry.ts";
import { quoted } from "../shown.ts";
import { type Contributions, oldLists } from "./contributions.ts";
import { entriesOf, isPlainObject, ownEntry, storedList, storedValue, unreadable } from "./plugin-entries.ts";

export interface PluginToCompare {
  /** The name of its package. */
  name: string;
  code: object;
  /** What stands in its `contributes`, read once. */
  brought: Contributions;
  /** Its `actions`, `hooks` and `jobs`, if any, have the form that `checkKeys` asks for. */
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
const codeFields = [...edgeFields, "contributes", "key", "provides", "requires", "services", "start", "stop"];
const manifestFields = [
  "actions",
  "answers",
  "extends",
  "follows",
  "format",
  "framework",
  "hooks",
  "jobs",
  "key",
  "module",
  "provides",
  "requires",
  "routes",
  "runsAs",
  "schema",
  "services",
  "settings",
  "singletons",
];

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

/** Says the new form too. A guard in one of these lists would be gone otherwise, and nobody would notice. */
function oldForm(lists: readonly string[], plugin: string, report: Report): LoadProblem {
  const names = lists.map(quoted).join(", ");
  const message = `The code of ${plugin} has the old form with ${names}. The framework no longer reads that, so nothing in it would have an effect.`;
  const repair = `write all of its actions, hooks and jobs into one list: definePlugin({ key: ..., contributes: [closeTicket, onHold] })`;
  return report(lists.join(", "), message, repair, []);
}

function checkFields(code: object, manifest: object, plugin: string, report: Report): LoadProblem[] {
  const inCode = inOrder(entriesOf(code).keys()).filter((field) => ![...codeFields, ...oldLists].includes(field));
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

/** Something that only the code brings, or only the manifest names. */
function onOneSide({ field, name }: Required<Entry>, isInCode: boolean, plugin: string, report: Report): LoadProblem {
  const what = field.slice(0, -1);
  const repair = isInCode
    ? `add ${quoted(name)} to "${field}" in ${manifestFile}, or take it out of its code`
    : `take ${quoted(name)} out of "${field}" in ${manifestFile}, or add the ${what} to its code`;
  const message = isInCode
    ? `The code of ${plugin} has the ${what} ${safeText(name)}, and its manifest does not name it.`
    : `The manifest of ${plugin} names the ${what} ${safeText(name)}, and its code does not have it.`;
  return report(placeOf(field, name), message, repair, [name]);
}

/** The manifest has a list for each kind: with names, or with an object that has one and says more. */
function statedIn(manifest: object, { kind, namedBy }: PluginKind): Map<string, unknown> {
  const list = storedList(entriesOf(manifest).get(`${kind}s`));
  return new Map(
    list.flatMap((stated): [string, unknown][] => {
      const name = isPlainObject(stated) ? storedValue(stated, namedBy ?? "name") : stated;
      return typeof name === "string" ? [[name, stated]] : [];
    }),
  );
}

/** The same of each kind in any order, and all that the kind wants to be stated. */
function checkEntries({ entries, others }: Contributions, manifest: object, plugin: string, report: Report) {
  const ofKinds = pluginKinds
    .filter(({ kind }) => kind !== "on")
    .flatMap((kind) => {
      // The start refuses one without a name, and two of one name (RFC 20 rule 22).
      const named = entries.filter((entry) => entry.kind === kind.kind && entry.name !== "");
      const inCode = new Map(named.map((entry) => [entry.name, entry]));
      const inManifest = statedIn(manifest, kind);
      const field = `${kind.kind}s`;
      return inOrder([...inCode.keys(), ...inManifest.keys()]).flatMap((name) => {
        const entry = inCode.get(name);
        if (entry === undefined || !inManifest.has(name)) {
          return [onOneSide({ field, name }, entry !== undefined, plugin, report)];
        }
        const ofEntry: Report = (place, message, repair, given) => report(place, message, repair, [name, ...given]);
        const stated = kind.manifest({ ...entry, definition: inManifest.get(name) });
        return Object.entries(kind.manifest(entry)).flatMap(([what, ours]) =>
          difference({ field: `${placeOf(field, name)}.${what}` }, ours, stated[what], plugin, ofEntry),
        );
      });
    });
  const ofFollows = checkFollows(entries, manifest, plugin, report);
  return [...others.map((other) => refusedAt(other, plugin, report)), ...ofKinds, ...ofFollows];
}

/** One list for all that follows events. So whoever reads the manifest, or what an update changes in it, sees what the plugin hears. */
function checkFollows(
  entries: Contributions["entries"],
  manifest: object,
  plugin: string,
  report: Report,
): LoadProblem[] {
  const field = "follows";
  const texts = (list: readonly unknown[]) => list.filter((one) => typeof one === "string");
  const inCode = new Set(
    entries
      .filter(({ kind }) => kind === "on")
      .flatMap(({ definition }) => {
        const events = isPlainObject(definition) ? storedValue(definition, "events") : undefined;
        return typeof events === "string" ? [events] : texts(storedList(events));
      }),
  );
  const stated = texts(storedList(entriesOf(manifest).get(field)));
  return inOrder([...inCode, ...stated])
    .filter((name) => !(inCode.has(name) && stated.includes(name)))
    .map((name) => {
      const isInCode = inCode.has(name);
      const message = isInCode
        ? `The code of ${plugin} follows the event ${safeText(name)}, and its manifest does not name it.`
        : `The manifest of ${plugin} names the event ${safeText(name)}, and nothing in its code follows it.`;
      const repair = isInCode
        ? `add ${quoted(name)} to "${field}" in ${manifestFile}, or take it out of its code`
        : `take ${quoted(name)} out of "${field}" in ${manifestFile}, or follow it in its code`;
      return report(placeOf(field, name), message, repair, [name]);
    });
}

/** Who may do what, and what stands around the code of others, is said by the app alone. */
function refusedAt({ file, value }: ExportedValue, plugin: string, report: Report): LoadProblem {
  const [kind, name] = ["kind", "name"].map((entry) => (isPlainObject(value) ? storedValue(value, entry) : undefined));
  if (typeof kind !== "string") {
    const message = `The code of ${plugin} brings something that no function of the framework gave. It would have no effect.`;
    return report(
      file,
      message,
      `write in "contributes" only what defineAction, defineHook, job, on, route, service and singleton give`,
      [],
    );
  }
  const which = `${safeText(kind)}${typeof name === "string" ? ` ${safeValue(name)}` : ""}`;
  const message = `The code of ${plugin} brings the ${which}, and a plugin cannot bring one.`;
  return report(file, message, "take it out. If the app needs it, it stands in the code of the app", [kind, name]);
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

/**
 * Every difference, by rule and then by name. It never throws, whatever the code holds. Those that would show a secret
 * are one problem without its text (RFC 11 rule 44).
 */
export function comparePlugin(
  { name, code, brought, manifest }: PluginToCompare,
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
  const checks = [differences, checkServices, checkFields, checkAnswer];
  const old = oldLists.filter((list) => ownEntry(code, list) !== undefined);
  const found = [
    ...checks.flatMap((check) => check(code, manifest, plugin, report)),
    // What the manifest names stands in the old lists then, and the problem about these says what to do.
    ...(old.length > 0 ? [oldForm(old, plugin, report)] : checkEntries(brought, manifest, plugin, report)),
  ];
  return [...new Set(found)];
}
