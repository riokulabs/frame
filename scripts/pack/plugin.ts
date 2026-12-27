// A package of its own, which uses the `@riokulabs/frame` of the app: a plugin of ours, or the one that sends numbers.
import { cpSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { bundle } from "./bundle.ts";
import { frame } from "./names.ts";
import { copySources, dependenciesOf, root, type Source, withInstalled } from "./sources.ts";
import { writeTypes } from "./types.ts";

const manifestFile = "plugin.manifest.json";

export async function packApart(folder: string, source: Source, name: string, ofFrame: string): Promise<string[]> {
  const { version } = source.manifest;
  copySources(source, join(folder, "src"));
  const ofPlugin = join(root, source.folder, manifestFile);
  if (existsSync(ofPlugin)) {
    cpSync(ofPlugin, join(folder, manifestFile));
  }
  const manifest = {
    name,
    version,
    private: true,
    license: "UNLICENSED",
    type: "module",
    exports: { ".": { types: "./types/index.d.ts", default: "./dist/index.js" } },
    dependencies: dependenciesOf([source]),
    peerDependencies: { [frame]: version },
  };
  writeFileSync(join(folder, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return withInstalled(folder, [source], async () => {
    // As in an app, where the plugin finds it beside itself.
    mkdirSync(join(folder, "node_modules", dirname(frame)), { recursive: true });
    symlinkSync(ofFrame, join(folder, "node_modules", frame));
    writeTypes(folder);
    return bundle({ folder, entries: { index: "index.ts" } });
  });
}
