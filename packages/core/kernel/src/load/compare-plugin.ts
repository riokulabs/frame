// The code of a plugin against its manifest, once the code is loaded (RFC 9 rules 35 to 39, RFC 20 rule 21).
import { type LoadProblem, type PluginManifest, safeText, safeValue } from "@unpublished/contracts";

export interface PluginToCompare {
  /** The name of its package. */
  name: string;
  code: object;
  /** Its `actions`, if any, are a list of names. */
  manifest: object;
}

type Report = (place: string, message: string, fix?: string) => LoadProblem;

const codeFields = ["actions", "key", "provides", "requires", "services", "start", "stop"];
const manifestFields = ["actions", "format", "key", "module", "provides", "requires", "schema", "settings"];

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
function entriesOf(value: unknown): Map<string, unknown> {
  if (!isPlainObject(value)) {
    return new Map();
  }
  const names = attempt(() => Object.keys(value), []);
  const entries = names.map((name) => [name, attempt<unknown>(() => value[name], unreadable)] as const);
  return new Map(entries.filter(([, entry]) => entry !== undefined));
}

const inOrder = (names: Iterable<string>): string[] => [...new Set(names)].sort((a, b) => (a < b ? -1 : 1));

const placeOf = (field: string, name: string): string => {
  const shown = safeText(name);
  return `${field}[${shown === name ? `"${name}"` : shown}]`;
};

/** Rule 35 for one value, or for a whole field when a side has no object there. */
function difference(place: string, code: unknown, manifest: unknown, plugin: string, report: Report): LoadProblem[] {
  if (code === manifest) {
    return [];
  }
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
  return [report(place, message)];
}

function differences(code: object, manifest: object, plugin: string, report: Report): LoadProblem[] {
  const [ofCode, ofManifest] = [entriesOf(code), entriesOf(manifest)];
  const compare = (place: string, ours: unknown, theirs: unknown) => difference(place, ours, theirs, plugin, report);
  const whole: LoadProblem[] = compare("key", ofCode.get("key"), ofManifest.get("key"));
  const named: { name: string; problems: LoadProblem[] }[] = [];
  for (const field of ["provides", "requires"]) {
    const [ours, theirs] = [ofCode.get(field), ofManifest.get(field)];
    if (![ours, theirs].every((value) => value === undefined || isPlainObject(value))) {
      whole.push(...compare(field, ours, theirs));
      continue;
    }
    const [inCode, inManifest] = [entriesOf(ours), entriesOf(theirs)];
    for (const name of new Set([...inCode.keys(), ...inManifest.keys()])) {
      named.push({ name, problems: compare(placeOf(field, name), inCode.get(name), inManifest.get(name)) });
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
      return report(placeOf("services", name), message);
    }),
    ...unusable.map((name) => {
      const found = services.has(name)
        ? "the service in its code is no plain object with methods"
        : "its code has no service for it";
      const message = `The manifest of ${plugin} provides ${safeText(name)}, but ${found}.`;
      const fix = `tell the author of ${plugin}: the service has to be a plain object with its methods, no instance of a class.`;
      return report(placeOf("provides", name), message, fix);
    }),
  ];
}

function checkFields(code: object, manifest: object, plugin: string, report: Report): LoadProblem[] {
  const inCode = inOrder(entriesOf(code).keys()).filter((field) => !codeFields.includes(field));
  const inManifest = inOrder(entriesOf(manifest).keys()).filter(
    (field) => !(manifestFields.includes(field) || inCode.includes(field)),
  );
  const fix = `use a version of the framework that knows the field, or tell the author of ${plugin}: the manifest has to be built again without it.`;
  return [
    ...inCode.map(safeText).map((field) => {
      const message = `The code of ${plugin} has the field ${field}, which no plugin has. It would have no effect.`;
      return report(field, message);
    }),
    ...inManifest.map(safeText).map((field) => {
      const message = `The manifest of ${plugin} has the field ${field}, which this version of the framework does not know.`;
      return report(field, message, fix);
    }),
  ];
}

/** An entry of its own, without running a getter. */
const storedValue = (holder: object, name: string | number): unknown =>
  attempt<unknown>(() => Object.getOwnPropertyDescriptor(holder, name)?.value, undefined);

/** The names that can be read. The catalog of actions refuses a definition without one (RFC 20 rule 22). */
function actionNames(code: object): Set<string> {
  const list = entriesOf(code).get("actions");
  if (!attempt(() => Array.isArray(list), false)) {
    return new Set();
  }
  const actions = list as readonly unknown[];
  const names = Array.from({ length: attempt(() => actions.length, 0) }, (_, index) => {
    const definition = storedValue(actions, index);
    return isPlainObject(definition) ? storedValue(definition, "name") : undefined;
  });
  return new Set(names.filter((name) => typeof name === "string"));
}

function checkActions(code: object, manifest: object, plugin: string, report: Report): LoadProblem[] {
  const inCode = actionNames(code);
  const inManifest = new Set((manifest as Partial<PluginManifest>).actions);
  const inOne = [...inCode, ...inManifest].filter((name) => !(inCode.has(name) && inManifest.has(name)));
  return inOrder(inOne).map((name) => {
    const message = inCode.has(name)
      ? `The code of ${plugin} has the action ${safeText(name)}, and its manifest does not name it.`
      : `The manifest of ${plugin} names the action ${safeText(name)}, and its code does not have it.`;
    return report(placeOf("actions", name), message);
  });
}

/** Every difference, by rule and then by name. It never throws, whatever the code holds. */
export function comparePlugin({ name, code, manifest }: PluginToCompare): LoadProblem[] {
  const plugin = safeText(name);
  const buildAgain = `tell the author of ${plugin}: the manifest has to be built again from the code.`;
  const report: Report = (place, message, fix = buildAgain) => ({
    code: "plugin.manifest_mismatch",
    plugins: [name],
    message,
    where: [`${plugin}: ${place}`],
    fix,
  });
  return [differences, checkServices, checkFields, checkActions].flatMap((check) =>
    check(code, manifest, plugin, report),
  );
}
