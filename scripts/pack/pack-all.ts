// Makes the packages that people will install, each as a folder and as the file that npm would send. It publishes nothing:
// every package.json that it writes says "private".
import { execFile } from "node:child_process";
import { chmodSync, cpSync, globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { contentProblems, filesFrom, importProblems, textProblems } from "./contents.ts";
import { packFrame } from "./frame.ts";
import { apart, frame } from "./names.ts";
import { packApart } from "./plugin.ts";
import { root, sourcesIn, strayFiles } from "./sources.ts";

const run = promisify(execFile);

export interface Packed {
  readonly name: string;
  readonly folder: string;
  /** The files that come from the repository as they are, and their types. */
  readonly ours: readonly string[];
  /** What its code imports from others. */
  readonly imports: readonly string[];
}

/** The files that somebody runs. */
const commands: readonly string[] = ["command.js", "create.js"];

const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));

/** The package behind `npm create`. It has no code of its own, so that there is one way to make an app. */
function packCreate(folder: string, ofFrame: string): Packed {
  const { version, engines } = readJson(join(ofFrame, "package.json"));
  const name = "@riokulabs/create-frame";
  mkdirSync(folder, { recursive: true });
  cpSync(join(import.meta.dirname, "create-frame.js"), join(folder, "create.js"));
  const manifest = {
    ...{ name, version, private: true, license: "UNLICENSED", type: "module", engines },
    ...{ bin: { "create-frame": "./create.js" }, dependencies: { [frame]: version } },
  };
  writeFileSync(join(folder, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return { name, folder, ours: [], imports: [frame] };
}

/** The same on every computer, whatever rights new files get there. Otherwise the same code would give other bytes. */
function setRights({ folder }: Packed) {
  for (const entry of globSync("**", { cwd: folder, withFileTypes: true })) {
    if (entry.isFile()) {
      chmodSync(join(entry.parentPath, entry.name), commands.includes(entry.name) ? 0o755 : 0o644);
    }
  }
}

/** Makes the file that npm would send, and gives what is wrong with it. */
export async function problemsIn({ name, folder, ours, imports }: Packed): Promise<string[]> {
  const args = ["pack", "--json", "--ignore-scripts", "--offline", "--pack-destination", ".."];
  const { stdout } = await run("npm", args, { cwd: folder });
  const [{ files }]: [{ files: { path: string }[] }] = JSON.parse(stdout);
  const paths = files.map(({ path }) => path).filter((path) => !/^types\/kysely\/.*\.d\.ts$/u.test(path));
  const { dependencies = {}, peerDependencies = {} } = readJson(join(folder, "package.json"));
  const installed = Object.keys({ ...dependencies, ...peerDependencies, [name]: "" });
  return [
    ...contentProblems(name, paths, ours),
    ...importProblems(name, imports, installed),
    ...paths.flatMap((path) => textProblems(`${name}: ${path}`, readFileSync(join(folder, path), "utf8"))),
  ];
}

/** Writes them to the folder `out`. */
export async function packAll(out: string): Promise<{ packed: Packed[]; problems: string[] }> {
  const { engines } = readJson(join(root, "package.json"));
  const { command } = readJson(join(root, "identity.json"));
  const ofFrame = join(out, "frame");
  const { sources, imports } = await packFrame(ofFrame, engines, command);
  const ours = sources.flatMap((source) => filesFrom(source, `${source.name}/`));
  const available = new Map(sourcesIn("packages/plugins", "packages/public").map((source) => [source.name, source]));
  const others = apart.map(async ({ folder: from, name }): Promise<Packed> => {
    const source = available.get(from);
    if (source === undefined) {
      throw new Error(`There is no package ${from} that could be packed by itself.`);
    }
    const folder = join(out, basename(name));
    return { name, folder, ours: filesFrom(source), imports: await packApart(folder, source, name, ofFrame) };
  });
  const packed = [
    { name: frame, folder: ofFrame, ours, imports },
    ...(await Promise.all(others)),
    packCreate(join(out, "create-frame"), ofFrame),
  ];
  packed.forEach(setRights);
  const stray = strayFiles(["packages/core", "packages/public", "packages/plugins"]);
  return { packed, problems: [...stray, ...(await Promise.all(packed.map(problemsIn))).flat()] };
}
