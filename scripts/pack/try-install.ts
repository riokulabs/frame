// `node scripts/pack/try-install.ts`: installs the packages of "packed" with npm and with pnpm, each with what it does by
// itself, makes an app and checks it. It needs the network, because the packages of others come from npm.
import { execFileSync } from "node:child_process";
import { globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { root } from "./sources.ts";

const { packageManager } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const programs = ["npm@12.2.3", packageManager];

/** Where each package of ours is, since nobody can download it. */
const files = Object.fromEntries(
  globSync("packed/*/package.json", { cwd: root }).map((path) => {
    const { name, version } = JSON.parse(readFileSync(join(root, path), "utf8"));
    return [name, `file:${join(root, "packed", `${name.slice(1).replace("/", "-")}-${version}.tgz`)}`];
  }),
);

function tryWith(program: string, place: string): void {
  const run = (cwd: string, command: string, ...args: string[]) =>
    execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], timeout: 180_000 });
  const install = (folder: string) => run(folder, "npx", "--yes", program, "install");
  mkdirSync(place);
  const { "@riokulabs/create-frame": create, "@riokulabs/frame": frame } = files;
  const dependencies = { "@riokulabs/create-frame": create, "@riokulabs/frame": frame };
  // Without the second entry, pnpm would ask npm for the frame that create-frame needs.
  writeFileSync(join(place, "package.json"), JSON.stringify({ private: true, dependencies }));
  writeFileSync(join(place, "pnpm-workspace.yaml"), JSON.stringify({ overrides: files }));
  install(place);
  run(place, join(place, "node_modules/.bin/create-frame"), "desk", "--engine=postgres");

  const app = join(place, "desk");
  const manifest = JSON.parse(readFileSync(join(app, "package.json"), "utf8"));
  const own = Object.keys(manifest.dependencies).map((name) => [name, files[name]]);
  writeFileSync(join(app, "package.json"), JSON.stringify({ ...manifest, dependencies: Object.fromEntries(own) }));
  writeFileSync(join(app, "pnpm-workspace.yaml"), JSON.stringify({ overrides: files }));
  install(app);
  for (const [command = "", ...args] of [["fw-dev", "resolve"], ["fw-dev", "check"], ["tsc"]]) {
    console.log(
      `${program}: ${[command, ...args].join(" ")}\n${run(app, join(app, "node_modules/.bin", command), ...args)}`,
    );
  }
  // What only the package itself may import.
  const inner = `for (const name of ["@riokulabs/frame/dist/data.js", "#ours/data", "@riokulabs/frame/data"]) {
    await import(name).then(() => { throw new Error(name + " can be imported."); }, () => {});
  }`;
  run(app, process.execPath, "--input-type=module", "--eval", inner);
  const code = `import { testApp } from "@riokulabs/frame/testing"; testApp(5).catch(({ stack }) => console.log(stack));`;
  writeFileSync(join(app, "error.mjs"), code);
  const stack = run(app, process.execPath, "--enable-source-maps", "error.mjs");
  if (!/src\/testing\/app\/test-app\.ts:\d+:\d+/u.test(stack)) {
    throw new Error(`An error does not name our TypeScript:\n${stack}`);
  }
}

const place = mkdtempSync(join(tmpdir(), "install-"));
try {
  for (const [index, program] of programs.entries()) {
    tryWith(program, join(place, String(index)));
    console.log(`${program}: the packages can be installed and used.`);
  }
} finally {
  rmSync(place, { recursive: true });
}
