// Makes one file of a package, so that Node.js does not have to look for hundreds of them at the start.
import { mkdirSync, writeFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { join } from "node:path";
import { build, type Plugin } from "esbuild";

export interface Bundle {
  /** The folder of the package that is made. The code stands in its `src/` already. */
  readonly folder: string;
  /** The name of each file in `dist/`, without its ending, and from which file in `src/` it is made. */
  readonly entries: Readonly<Record<string, string>>;
  /** The packages of others that go into the file. */
  readonly packedIn?: readonly string[];
}

/** A path between two files stays inside. Any other name stays an import, unless `packedIn` has it. */
const others = (packedIn: readonly string[]): Plugin => ({
  name: "others",
  setup({ onResolve }) {
    onResolve({ filter: /^[^./]/ }, ({ path }) => (packedIn.includes(path) ? undefined : { path, external: true }));
  },
});

/** Gives the names that the files still import, and that somebody else has to bring. */
export async function bundle({ folder, entries, packedIn = [] }: Bundle): Promise<string[]> {
  const names = Object.keys(entries);
  const { outputFiles, metafile } = await build({
    absWorkingDir: folder,
    entryPoints: Object.entries(entries).map(([out, file]) => ({ out, in: join(folder, "src", file) })),
    outdir: join(folder, "dist"),
    bundle: true,
    write: false,
    metafile: true,
    // Files that one process loads beside each other have to share what they remember.
    splitting: names.length > 1,
    chunkNames: `${names[0]}-[hash]`,
    platform: "node",
    format: "esm",
    target: "node26",
    // An error names the real line of our TypeScript, which stands beside it.
    sourcemap: "linked",
    sourcesContent: false,
    logLevel: "warning",
    plugins: [others(packedIn)],
  });
  mkdirSync(join(folder, "dist"), { recursive: true });
  for (const { path, text } of outputFiles) {
    writeFileSync(path, path.endsWith(".map") ? mapWithoutOwnPaths(text) : text.replaceAll(ownPath, "$1"));
  }
  const imports = Object.values(metafile.outputs).flatMap((output) => output.imports);
  return imports.filter(({ external, path }) => external && !isBuiltin(path)).map(({ path }) => path);
}

/** Where a package of others lies on the computer that builds this. It stands in a comment before each of its files. */
const ownPath = /^(\/\/ ).*\/node_modules\//gmu;

function mapWithoutOwnPaths(text: string): string {
  const map: { sources: string[] } = JSON.parse(text);
  const sources = map.sources.map((source) => source.replace(/^.*\/node_modules\//u, ""));
  return JSON.stringify({ ...map, sources });
}
