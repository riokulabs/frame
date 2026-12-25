// Loads the code of plugins, and files of the app itself, one after another (RFC 9 rules 24 to 34, RFC 20 rule 14).
import { writeSync } from "node:fs";
import { resolve as absolutePath, join } from "node:path";
import { pathToFileURL } from "node:url";
import { isNativeError } from "node:util/types";
import { type LoadProblem, type PluginCode, type PluginManifest, safeText } from "@unpublished/contracts";
import { inWords } from "../in-words.ts";
import { showError } from "../show-error.ts";
import { shownPath } from "../shown.ts";
import { checkFile } from "./check-file.ts";
import { comparePlugin } from "./compare-plugin.ts";
import { type Contributions, contributionsOf } from "./contributions.ts";
import { type HoldsSecret, knownSecrets, secretsUnknown } from "./holds-secret.ts";
import { lostDefinitions } from "./lost-definitions.ts";
import { isPlainObject } from "./plugin-entries.ts";

/** What is loaded next: the plugin with this name, or this file of the app itself. */
export type Loading = { readonly plugin: string } | { readonly file: string };

interface Plugin {
  name: string;
  folder: string;
  manifest: PluginManifest;
}

/** What to do about each reason that a plugin and a file of the app share. */
interface Fixes {
  missing: string;
  outside: string;
  typed: string;
  noModule: string;
  ownError: string;
  /** For a mistake in the code whose place nobody knows. `file` is the one that was loaded. */
  noPlace: (file: string) => string;
  ended: string;
  tooLong: string;
}

/** One file with code. */
interface Source {
  folder: string;
  /** From the folder. */
  file: string;
  /** Such as "The plugin". */
  subject: string;
  /** Whose folder it is, such as "the plugin's". */
  whose: string;
  /** Who says what an error of the file says, if it is a plugin. */
  plugin?: string;
  fixes: Fixes;
  /** An error with such a text is not shown. Without it, no text is. */
  holdsSecret: HoldsSecret | undefined;
  problemOf(reason: Reason): LoadProblem;
}

/** Why the code was not loaded, and what to do about it. */
interface Reason {
  message: string;
  fix: string;
  /** Where the error of the code comes from. */
  places?: string[];
}

type Outcome<T> = { value: T } | { reason: Reason };

const ofPlugin: Fixes = {
  missing:
    "build the plugin if it is yours. Otherwise its author has to publish this file, or correct module in the manifest.",
  outside: "the plugin's author has to put the file itself in the plugin's folder.",
  typed: "the plugin's author has to publish JavaScript.",
  noModule: 'the plugin\'s author has to write "type": "module" in its package.json, or end the file in .mjs.',
  ownError:
    "if a package is missing, install it. Otherwise correct the code if the plugin is yours, or tell its author.",
  noPlace: (file) =>
    `if the plugin is yours, run this file with node, which names the file and the line: ${file}. Otherwise tell its author.`,
  ended: "the plugin's author has to take process.exit() out of the code that runs on loading.",
  tooLong: "the plugin's author has to move work and waiting out of the code that runs on loading.",
};
const ofApp: Fixes = {
  missing: "put the file there.",
  outside: "put the file itself in the app's folder.",
  typed: "write it in JavaScript.",
  noModule: 'write "type": "module" in the package.json of the app, or end the file in .mjs.',
  ownError: "if a package is missing, install it. Otherwise correct the file.",
  noPlace: (file) => `run this file with node, which names the file and the line: ${file}.`,
  ended: "take process.exit() out of the code that runs on loading.",
  tooLong: "move work and waiting out of the code that runs on loading.",
};

const pluginSource = ({ name, folder, manifest }: Plugin, holdsSecret: HoldsSecret | undefined): Source => ({
  holdsSecret,
  ...{ folder, file: manifest.module, subject: "The plugin", whose: "the plugin's", plugin: name, fixes: ofPlugin },
  problemOf: ({ message, fix, places = [] }) => ({
    ...{ code: "plugin.load_failed", plugins: [name], message, fix },
    where: [manifest.module, ...places].map((place) => `${name}: ${place}`),
  }),
});
const appSource = (folder: string, file: string): Source => ({
  ...{ folder, file, subject: "The file", whose: "the app's", fixes: ofApp },
  holdsSecret: knownSecrets(), // The app was loaded before its own files.
  problemOf: ({ message, fix, places = [] }) => ({
    ...{ code: "app.load_failed", plugins: [], message, fix },
    where: [shownPath(file), ...places],
  }),
});

const noPlugin: Reason = {
  message: "The code has no plugin as its default export, or one that is no plain object.",
  fix: "the plugin's author has to export it: export default { key: ... }. Its services, if any, are a plain object too.",
};
const wrongKind = (name: string, kind: "function" | "list"): Reason => ({
  message: `"${name}" in the code is no ${kind}.`,
  fix: `the plugin's author has to write it as a ${kind === "list" ? "list of definitions" : kind}, or leave it out.`,
});

function ownError({ plugin, folder, file, fixes, holdsSecret }: Source, error: unknown): Reason {
  if (holdsSecret === undefined) {
    return secretsUnknown(fixes.ownError);
  }
  const { text, places } = showError(plugin, error, holdsSecret);
  if (isNativeError(error) && error instanceof SyntaxError && places.length === 0) {
    return {
      message: `${text}
Node.js does not say here in which file and line this is.`,
      fix: fixes.noPlace(shownPath(join(folder, file))),
    };
  }
  return { message: text, places, fix: fixes.ownError };
}

async function refusalOf({ folder, file, whose, fixes }: Source): Promise<Reason | undefined> {
  const fault = await checkFile(folder, file);
  switch (fault?.reason) {
    case undefined:
      return undefined;
    case "absent":
      return { message: `There is no file ${safeText(fault.path)}.`, fix: fixes.missing };
    case "outside":
      return { message: `The file is a link to ${safeText(fault.path)}, outside ${whose} folder.`, fix: fixes.outside };
    case "typescript":
      return { message: "The code is TypeScript, which Node.js does not run below node_modules.", fix: fixes.typed };
    case "no_module":
      return { message: "The code is no ES module.", fix: fixes.noModule };
  }
}

/** The other fields are compared with the manifest later. */
const isPlugin = (value: unknown): value is PluginCode =>
  isPlainObject(value) && (value.services === undefined || isPlainObject(value.services));

function pluginIn({ default: given }: Module): Outcome<PluginCode> {
  if (!isPlugin(given)) {
    return { reason: noPlugin };
  }
  const wrong = (["start", "stop"] as const).find(
    (name) => given[name] !== undefined && typeof given[name] !== "function",
  );
  if (wrong !== undefined) {
    return { reason: wrongKind(wrong, "function") };
  }
  // A list whose length throws is an error of the code. Otherwise it would count as empty, without a word.
  return given.contributes === undefined || (Array.isArray(given.contributes) && given.contributes.length >= 0)
    ? { value: given }
    : { reason: wrongKind("contributes", "list") };
}

type Module = Readonly<Record<string, unknown>>;

let isListening = false;
/** Whether code is being loaded. Then the loader reports an error that nobody caught, and names the plugin or the file. */
export const isLoadingCode = (): boolean => isListening;

const oneTurn = () => new Promise((resolve) => setImmediate(resolve));

/** Runs the code, and takes from the module what it gives. Of all that goes wrong, the first counts. */
async function run<T>(source: Source, milliseconds: number, take: (module: Module) => Outcome<T>): Promise<Outcome<T>> {
  const { fixes, subject } = source;
  const tooLong = { message: `The code was not loaded within ${milliseconds} milliseconds.`, fix: fixes.tooLong };
  let reason: Reason | undefined;
  let taken: { value: T } | undefined;
  let loading = true;
  const started = performance.now();
  // Code that never pauses also holds up the timer, so the clock counts too.
  const isLate = () => loading && performance.now() - started > milliseconds;
  const fail = (next: Reason): Reason => {
    reason ??= isLate() ? tooLong : next;
    return reason;
  };
  const onError = (error: unknown) => {
    fail(ownError(source, error));
  };
  const onExit = () => {
    const ended = { message: `${subject} ended the process while it was loaded.`, fix: fixes.ended };
    writeSync(2, inWords(source.problemOf(fail(ended))));
    process.exit(1); // Now, because a listener of the code could still change the exit code.
  };
  const onLoaded = (module: Module) => {
    const outcome = take(module);
    if ("reason" in outcome || isLate()) {
      fail("reason" in outcome ? outcome.reason : tooLong);
    } else {
      taken = outcome;
    }
  };
  const limit = Promise.withResolvers<void>();
  const timer = setTimeout(() => {
    fail(tooLong);
    limit.resolve();
  }, milliseconds);
  isListening = true;
  process.on("uncaughtException", onError).on("unhandledRejection", onError);
  process.prependListener("exit", onExit); // Before the one of `runApp`, which does not know the plugin.
  // An address, because a path may have a character such as # or % in it.
  const address = pathToFileURL(join(source.folder, source.file)).href;
  await Promise.race([import(address).then(onLoaded).catch(onError), limit.promise]);
  loading = false;
  clearTimeout(timer);
  await oneTurn(); // What the code left behind may still fail.
  isListening = false;
  process.off("uncaughtException", onError).off("unhandledRejection", onError).off("exit", onExit);
  return taken === undefined || reason !== undefined ? { reason: fail(tooLong) } : taken;
}

/** Looks at the file first, and runs it only when nothing is wrong with it. */
async function load<T>(source: Source, milliseconds: number, take: (module: Module) => Outcome<T>) {
  const refusal = await refusalOf(source).catch((error: unknown) => ownError(source, error));
  const outcome = refusal === undefined ? await run(source, milliseconds, take) : { reason: refusal };
  return "reason" in outcome ? { problem: source.problemOf(outcome.reason) } : outcome;
}

/**
 * Loads the code of each plugin from the folder of its manifest. One run gives every problem. Without `holdsSecret`,
 * nobody knows the secrets, and no text of an error is shown.
 */
export async function loadPlugins(
  plugins: readonly Plugin[],
  holdsSecret: HoldsSecret | undefined,
  milliseconds = 10_000,
  onLoad: (next: Loading) => void = () => {},
): Promise<
  | { ok: true; code: ReadonlyMap<string, PluginCode>; entries: ReadonlyMap<string, Contributions["entries"]> }
  | { ok: false; problems: LoadProblem[] }
> {
  const code = new Map<string, PluginCode>();
  const entries = new Map<string, Contributions["entries"]>();
  const isSecret = holdsSecret ?? (() => false); // Of names in the code, which are no text of an error.
  const lost = lostDefinitions(isSecret);
  const problems: LoadProblem[] = [];
  for (const plugin of plugins.toSorted((a, b) => (a.name < b.name ? -1 : 1))) {
    onLoad({ plugin: plugin.name });
    const loaded = await lost.watch(plugin, () => load(pluginSource(plugin, holdsSecret), milliseconds, pluginIn));
    if ("problem" in loaded) {
      problems.push(loaded.problem);
      continue;
    }
    const brought = contributionsOf(plugin.manifest.key, loaded.value);
    problems.push(...comparePlugin({ ...plugin, code: loaded.value, brought }, isSecret));
    code.set(plugin.name, loaded.value);
    entries.set(plugin.name, brought.entries);
  }
  problems.push(...lost.problems());
  return problems.length === 0 ? { ok: true, code, entries } : { ok: false, problems };
}

const exportedFrom: Readonly<Record<string, string>> = {
  actions: "an action",
  hooks: "a hook",
  jobs: "a job",
  access: "a role, restriction or attribute",
};
const exported = (file: string) => exportedFrom[file.split("/")[0] ?? ""] ?? "something that the framework reads there";
const empty = (file: string): Reason => ({
  message: "The file exports nothing.",
  fix: `export ${exported(file)}, or move the file out of ${file.split("/")[0]}.`,
});
function exportsOf(file: string, module: Module): Outcome<{ file: string; name: string; value: unknown }[]> {
  const all = Object.entries(module).map(([name, value]) => ({ file, name, value }));
  return all.length === 0 ? { reason: empty(file) } : { value: all };
}

/**
 * Loads files of the app itself, in the given order, and gives each of their exports. One run gives every problem.
 * `files` are paths from the folder of the app.
 */
export async function loadFiles(
  appFolder: string,
  files: readonly string[],
  milliseconds = 10_000,
): Promise<
  | { ok: true; exports: readonly { file: string; name: string; value: unknown }[] }
  | { ok: false; problems: LoadProblem[] }
> {
  const folder = absolutePath(appFolder);
  const exports: { file: string; name: string; value: unknown }[] = [];
  const problems: LoadProblem[] = [];
  for (const file of files) {
    const loaded = await load(appSource(folder, file), milliseconds, (module) => exportsOf(file, module));
    if ("problem" in loaded) {
      problems.push(loaded.problem);
    } else {
      exports.push(...loaded.value);
    }
  }
  return problems.length === 0 ? { ok: true, exports } : { ok: false, problems };
}
