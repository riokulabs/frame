// `@riokulabs/frame`: everything to write, run and test an app.
import { cpSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bundle } from "./bundle.ts";
import { apart, frame, sender } from "./names.ts";
import { copySources, dependenciesOf, type Source, sourcesIn, withInstalled } from "./sources.ts";
import { copyTypes, writeTypes } from "./types.ts";

/** Only `database` uses it, nobody sees it, and it is a third of the files that load at the start. */
const packedIn = ["kysely"];

/** Each package becomes one file. These also have files that Node.js starts by their own name, in a process or a thread. */
const more: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  cli: {
    command: "command.ts",
    "app-in-child": "window/app-in-child.ts",
    "check-in-child": "commands/check-in-child.ts",
    "dev-in-child": "dev/dev-in-child.ts",
    "orphan-in-thread": "orphan-in-thread.ts",
    "readers-in-child": "commands/readers-in-child.ts",
    "roles-in-child": "commands/roles-in-child.ts",
    "routes-in-child": "commands/routes-in-child.ts",
  },
  database: { "code-child": "run/by-code/code-child.ts" },
  testing: {
    entry: "conformance/entry.ts",
    preload: "guard/preload.ts",
    "rare-run": "conformance/rare-run.ts",
    reporter: "conformance/reporter.ts",
    tell: "conformance/tell.ts",
    world: "leaks/world.ts",
  },
};

const within = (name: string, files: Readonly<Record<string, string>>) =>
  Object.fromEntries(Object.entries(files).map(([out, file]) => [out, `${name}/${file}`]));

const manifestOf = (sources: readonly Source[], engines: object, command: string) => {
  const address = (name: string) => ({ types: `./types/${name}/index.d.ts`, default: `./dist/${name}.js` });
  return {
    name: frame,
    version: sources[0]?.manifest.version,
    private: true,
    license: "UNLICENSED",
    type: "module",
    engines,
    bin: { [command]: "./dist/command.js" },
    exports: {
      ".": address("sdk"),
      "./testing": address("testing"),
      "./app": address("app"),
      "./telemetry": address("telemetry"),
    },
    imports: { "#ours/*": address("*") },
    dependencies: dependenciesOf(sources, packedIn),
    // Whoever sends numbers installs it. Named here, each package manager puts it where the framework finds it.
    peerDependencies: { [sender]: sources[0]?.manifest.version },
    peerDependenciesMeta: { [sender]: { optional: true } },
  };
};

/** The compiler has to know the package that is made after this one. The declaration goes with the links. */
function declareSender(folder: string): void {
  const place = join(folder, "node_modules", sender);
  mkdirSync(place, { recursive: true });
  writeFileSync(join(place, "package.json"), JSON.stringify({ name: sender, type: "module", types: "./index.d.ts" }));
  writeFileSync(join(place, "index.d.ts"), "export declare const openTelemetry: (start: object) => any;\n");
}

/** Gives the packages that it is made of, and the names that the code imports from others. */
export async function packFrame(folder: string, engines: object, command: string) {
  const sources = sourcesIn("packages/core", "packages/public").filter(
    ({ name }) => !apart.some(({ folder }) => folder === name),
  );
  for (const source of sources) {
    copySources(source, join(folder, "src", source.name));
  }
  writeFileSync(join(folder, "package.json"), `${JSON.stringify(manifestOf(sources, engines, command), null, 2)}\n`);
  const imports = await withInstalled(folder, sources, async () => {
    declareSender(folder);
    // Its own types do not exist yet, so each name leads to the source.
    writeTypes(folder, {
      "#ours/*": [join(folder, "src/*/index.ts")],
      [frame]: [join(folder, "src/sdk/index.ts")],
    });
    for (const name of packedIn) {
      const from = realpathSync(join(folder, "node_modules", name));
      copyTypes(name, join(from, "dist"), folder);
      // Its license asks for that wherever its code goes.
      cpSync(join(from, "LICENSE"), join(folder, `licenses/${name}.txt`));
    }
    return Promise.all(
      sources.map(({ name }) => {
        const entries = { [name]: `${name}/index.ts`, ...within(name, more[name] ?? {}) };
        return bundle({ folder, entries, packedIn });
      }),
    );
  });
  return { sources, imports: imports.flat() };
}
