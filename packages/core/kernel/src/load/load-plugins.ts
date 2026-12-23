// Loads the code of plugins, one after another (RFC 9, rules 24 to 34).
import { writeSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { findPackageJSON } from "node:module";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { type LoadProblem, type PluginCode, type PluginManifest, safeText } from "@unpublished/contracts";
import { inWords } from "../in-words.ts";
import { showError } from "../show-error.ts";
import { comparePlugin, isPlainObject } from "./compare-plugin.ts";
import type { HoldsSecret } from "./holds-secret.ts";

interface Plugin {
  name: string;
  folder: string;
  manifest: PluginManifest;
}

/** Why the code of a plugin was not loaded, and what to do about it. */
interface Reason {
  message: string;
  fix: string;
  /** Where the plugin's own error comes from. */
  places?: string[];
}

type Loaded = { code: PluginCode } | { reason: Reason };

const problemOf = ({ name, manifest }: Plugin, { message, fix, places = [] }: Reason): LoadProblem => ({
  code: "plugin.load_failed",
  plugins: [name],
  message,
  where: [manifest.module, ...places].map((place) => `${name}: ${place}`),
  fix,
});

const noPlugin: Reason = {
  message: "The code has no plugin as its default export, or one that is no plain object.",
  fix: "the plugin's author has to export it: export default { key: ... }. Its services, if any, are a plain object too.",
};
const noFunction = (name: string): Reason => ({
  message: `"${name}" in the code is no function.`,
  fix: "the plugin's author has to write it as a function, or leave it out.",
});
const noList: Reason = {
  message: '"actions" in the code is no list.',
  fix: "the plugin's author has to write it as a list of definitions, or leave it out.",
};
const ended: Reason = {
  message: "The plugin ended the process while it was loaded.",
  fix: "the plugin's author has to take process.exit() out of the code that runs on loading.",
};
const tooLong = (milliseconds: number): Reason => ({
  message: `The code was not loaded within ${milliseconds} milliseconds.`,
  fix: "the plugin's author has to move work and waiting out of the code that runs on loading.",
});

function ownError({ name }: Plugin, error: unknown, holdsSecret: HoldsSecret): Reason {
  const { text, places } = showError(name, error, holdsSecret);
  return {
    message: text,
    places,
    fix: "if a package is missing, install it. Otherwise tell the plugin's author.",
  };
}

/** Node.js reads a package.json with a byte order mark too. */
const withoutMark = (text: string) => text.replace(/^\ufeff/u, "");

async function isEsModule(file: string): Promise<boolean> {
  if (file.endsWith(".mjs")) {
    return true;
  }
  if (file.endsWith(".cjs")) {
    return false; // Behind a link with another name.
  }
  const manifest = findPackageJSON(pathToFileURL(file));
  try {
    return manifest !== undefined && JSON.parse(withoutMark(await readFile(manifest, "utf8"))).type === "module";
  } catch {
    return false;
  }
}

/** What keeps the file from being run at all, or undefined. Throws for a `package.json` that Node.js cannot read. */
async function refusalOf({ folder, manifest }: Plugin): Promise<Reason | undefined> {
  const path = join(folder, manifest.module);
  // Node.js follows links as well, and judges a file by the place where it really is.
  const file = await realpath(path).catch(() => undefined);
  if (file === undefined || !(await stat(file)).isFile()) {
    return {
      message: `There is no file ${safeText(path)}.`,
      fix: "build the plugin if it is yours. Otherwise its author has to publish this file, or correct module in the manifest.",
    };
  }
  if (!file.startsWith(`${await realpath(folder)}${sep}`)) {
    return {
      message: `The file is a link to ${safeText(file)}, outside the plugin's folder.`,
      fix: "the plugin's author has to put the file itself in the plugin's folder.",
    };
  }
  if (file.endsWith(".ts") && file.split(sep).includes("node_modules")) {
    return {
      message: "The code is TypeScript, which Node.js does not run below node_modules.",
      fix: "the plugin's author has to publish JavaScript.",
    };
  }
  if (!(await isEsModule(file))) {
    return {
      message: "The code is no ES module.",
      fix: 'the plugin\'s author has to write "type": "module" in its package.json, or end the file in .mjs.',
    };
  }
  return undefined;
}

/** The other fields are compared with the manifest later. */
const isPlugin = (value: unknown): value is PluginCode =>
  isPlainObject(value) && (value.services === undefined || isPlainObject(value.services));

let isListening = false;
/** Whether code is being loaded. Then the loader reports an error that nobody caught, and names the plugin. */
export const isLoadingCode = (): boolean => isListening;

const oneTurn = () => new Promise((resolve) => setImmediate(resolve));

/** Runs the code. Of all that goes wrong, the first counts. */
async function run(plugin: Plugin, holdsSecret: HoldsSecret, milliseconds: number): Promise<Loaded> {
  let reason: Reason | undefined;
  let code: PluginCode | undefined;
  let loading = true;
  const started = performance.now();
  // Code that never pauses also holds up the timer, so the clock counts too.
  const isLate = () => loading && performance.now() - started > milliseconds;
  const fail = (next: Reason): Reason => {
    reason ??= isLate() ? tooLong(milliseconds) : next;
    return reason;
  };
  const onError = (error: unknown) => {
    fail(ownError(plugin, error, holdsSecret));
  };
  const onExit = () => {
    writeSync(2, inWords(problemOf(plugin, fail(ended))));
    process.exit(1); // Now, because a listener of the plugin could still change the exit code.
  };
  const onLoaded = (module: { default?: unknown }) => {
    const given = module.default;
    if (!isPlugin(given)) {
      fail(noPlugin);
      return;
    }
    const wrong = (["start", "stop"] as const).find(
      (name) => given[name] !== undefined && typeof given[name] !== "function",
    );
    if (wrong !== undefined || isLate()) {
      fail(wrong === undefined ? noPlugin : noFunction(wrong));
    } else if (given.actions !== undefined && !Array.isArray(given.actions)) {
      fail(noList);
    } else {
      code = given;
    }
  };
  const limit = Promise.withResolvers<void>();
  const timer = setTimeout(() => {
    fail(tooLong(milliseconds));
    limit.resolve();
  }, milliseconds);
  isListening = true;
  process.on("uncaughtException", onError).on("unhandledRejection", onError);
  process.prependListener("exit", onExit); // Before the one of `runApp`, which does not know the plugin.
  // An address, because a path may have a character such as # or % in it.
  const address = pathToFileURL(join(plugin.folder, plugin.manifest.module)).href;
  await Promise.race([import(address).then(onLoaded).catch(onError), limit.promise]);
  loading = false;
  clearTimeout(timer);
  await oneTurn(); // What the code left behind may still fail.
  isListening = false;
  process.off("uncaughtException", onError).off("unhandledRejection", onError).off("exit", onExit);
  return code === undefined || reason !== undefined ? { reason: fail(noPlugin) } : { code };
}

/** Loads the code of each plugin from the folder of its manifest. One run gives every problem. */
export async function loadPlugins(
  plugins: readonly Plugin[],
  holdsSecret: HoldsSecret,
  milliseconds = 10_000,
): Promise<{ ok: true; code: ReadonlyMap<string, PluginCode> } | { ok: false; problems: LoadProblem[] }> {
  const code = new Map<string, PluginCode>();
  const problems: LoadProblem[] = [];
  for (const plugin of plugins.toSorted((a, b) => (a.name < b.name ? -1 : 1))) {
    const refusal = await refusalOf(plugin).catch((error: unknown) => ownError(plugin, error, holdsSecret));
    const loaded = refusal === undefined ? await run(plugin, holdsSecret, milliseconds) : { reason: refusal };
    if ("reason" in loaded) {
      problems.push(problemOf(plugin, loaded.reason));
      continue;
    }
    problems.push(...comparePlugin({ ...plugin, code: loaded.code }));
    code.set(plugin.name, loaded.code);
  }
  return problems.length === 0 ? { ok: true, code } : { ok: false, problems };
}
