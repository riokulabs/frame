// What people will install, looked at as they will have it: from the packed file, in a folder outside this repository.
// This makes the packages once, which takes some seconds. tests/create.db-test.ts runs an app with them.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { SourceMap } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { contentProblems, importProblems, textProblems } from "./contents.ts";
import { withPublicNames } from "./names.ts";
import { packAll, problemsIn } from "./pack-all.ts";
import { root, strayFiles } from "./sources.ts";

const place = realpathSync(mkdtempSync(join(tmpdir(), "pack-")));
after(() => rmSync(place, { recursive: true }));
const { packed, problems } = await packAll(join(place, "packed"));

const app = join(place, "app");
const modules = join(app, "node_modules");
const frame = join(modules, "@riokulabs/frame");
mkdirSync(frame, { recursive: true });
execFileSync("tar", ["-xf", join(place, "packed/riokulabs-frame-0.0.0.tgz"), "-C", frame, "--strip-components=1"]);
const link = (name: string, from: string) => {
  mkdirSync(join(modules, name, ".."), { recursive: true });
  symlinkSync(realpathSync(join(root, from, "node_modules", name)), join(modules, name));
};
link("semver", "packages/core/kernel");
link("pg", "packages/core/database");
link("mariadb", "packages/core/database");
link("@types/node", "");
writeFileSync(join(app, "package.json"), '{ "type": "module" }');

/** Runs this code in the app, and gives what it printed. */
function run(code: string, ...flags: string[]) {
  writeFileSync(join(app, "code.ts"), code);
  const { stdout, stderr } = spawnSync(process.execPath, [...flags, "code.ts"], { cwd: app, encoding: "utf8" });
  return stdout + stderr;
}

test("each package has what the list names and nothing else, and nothing in it leads back to this repository", () => {
  assert.deepEqual(problems, []);
  const manifests = globSync("packed/*/package.json", { cwd: place });
  assert.equal(manifests.length, 5);
  for (const file of manifests) {
    const { private: isPrivate, scripts } = JSON.parse(readFileSync(join(place, file), "utf8"));
    assert.deepEqual([isPrivate, scripts], [true, undefined], file);
  }
});

/** What a file starts by its own name, in a process or a thread. `unread` are the places that this does not understand. */
function startedIn(text: string) {
  const places =
    text.match(/new URL\((?!"\.\.\/package\.json")[^()]*(?:\(import\.meta\.url\)[^()]*)?, import\.meta\.url\)/gu) ?? [];
  const names = [...text.matchAll(/new URL\((?:"\.\/([\w-]+)\.js"|`([\w-]+)\$\{extname\()/gu)].map(
    ([, a, b]) => a ?? b ?? "",
  );
  // A function that takes the name: then its calls say which.
  const [, called] = /const (\w+) = \(name: string\) => new URL\(`\$\{name\}\$\{extname\(/u.exec(text) ?? [];
  const calls = called === undefined ? [] : [...text.matchAll(new RegExp(`${called}\\("([\\w-]+)"\\)`, "gu"))];
  const unread = places.length - names.length - (called === undefined ? 0 : 1);
  return { names: [...names, ...calls.map(([, name = ""]) => name)], unread };
}

/** The files of ours in one of `dist`, with the parts that it shares with others. */
function madeFrom(file: string): string[] {
  const path = join(frame, "dist", file);
  if (!existsSync(path)) {
    return [];
  }
  const { sources }: { sources: string[] } = JSON.parse(readFileSync(`${path}.map`, "utf8"));
  const parts = [...readFileSync(path, "utf8").matchAll(/^(?:import|\} from) "\.\/([\w-]+\.js)";$/gmu)];
  return [...sources.map((source) => join("dist", source)), ...parts.flatMap(([, part = ""]) => madeFrom(part))];
}

test("whoever installs the framework gets nothing of OpenTelemetry, and an app starts without it", () => {
  const { dependencies, peerDependencies, peerDependenciesMeta } = JSON.parse(
    readFileSync(join(frame, "package.json"), "utf8"),
  );
  const sender = "@riokulabs/frame-telemetry";
  assert.deepEqual(
    Object.keys(dependencies).filter((name) => name.includes("telemetry")),
    [],
  );
  assert.deepEqual([Object.keys(peerDependencies), peerDependenciesMeta], [[sender], { [sender]: { optional: true } }]);
  assert.equal(existsSync(join(modules, sender)) || existsSync(join(modules, "@opentelemetry")), false);
  assert.equal(run('import { createApp } from "@riokulabs/frame/app"; console.log(typeof createApp);'), "function\n");
});

test("each file that the code starts by its own name is in the package, and no other one has this name there", () => {
  const wrong: string[] = [];
  const started = new Set<string>();
  for (const file of globSync("src/**/*.ts", { cwd: frame })) {
    const { names, unread } = startedIn(readFileSync(join(frame, file), "utf8"));
    if (unread !== 0) {
      wrong.push(`${file} starts a file in a way that this test cannot read.`);
    }
    for (const name of names) {
      const from = join(dirname(file), `${name}.ts`);
      started.add(from);
      if (!madeFrom(`${name}.js`).includes(from)) {
        wrong.push(`${file} starts ${from}, and dist/${name}.js is not made from it.`);
      }
    }
  }
  assert.deepEqual(wrong.sort(), []);
  assert.ok(started.has("src/cli/commands/check-in-child.ts") && started.has("src/testing/conformance/tell.ts"));
});

test("(S) a file too many or too few, a name of the repository, a path of the computer and a missing package are found", () => {
  const ours = ["src/a.ts"];
  const all = ["create.js", "package.json", ...ours];
  const name = "@riokulabs/create-frame";
  assert.deepEqual(contentProblems(name, all, ours), []);
  assert.deepEqual(contentProblems(name, [...all.slice(1), ".env", "src/a.test.ts"], ours), [
    `${name} has no file create.js.`,
    `${name} has the file .env, which contents.json does not name.`,
    `${name} has the file src/a.test.ts, which contents.json does not name.`,
  ]);
  assert.deepEqual(textProblems("a.js", 'import "#ours/data"; import "@riokulabs/frame";'), []);
  assert.equal(textProblems("a.js", 'import "@unpublished/data";').length, 1);
  assert.equal(textProblems("a.js.map", `"${root}/packages"`).length, 1);
  assert.equal(textProblems("a.js.map", '"../node_modules/.pnpm/kysely"').length, 1);
  assert.deepEqual(importProblems("a", ["#ours/data", "pg", "better-auth/api"], ["pg", "better-auth"]), []);
  assert.deepEqual(importProblems("a", ["kysely", "pg-native"], ["pg"]), [
    "a imports kysely, and nothing brings it along.",
    "a imports pg-native, and nothing brings it along.",
  ]);
});

test("(S) a file that Git does not have, and a test, are found before they get into a package", () => {
  const repository = join(place, "repository");
  const write = (file: string) => {
    mkdirSync(join(repository, file, ".."), { recursive: true });
    writeFileSync(join(repository, file), "");
  };
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repository });
  for (const file of [".gitignore", "packages/core/data/src/find.ts", "packages/core/data/test/find.test.ts"]) {
    write(file);
  }
  git("init", "--quiet");
  git("add", ".");
  assert.deepEqual(strayFiles(["packages/core"], repository), []);
  write("packages/core/data/src/find/find.test.ts");
  git("add", ".");
  write("packages/core/data/src/scratch.ts");
  assert.deepEqual(strayFiles(["packages/core"], repository), [
    "Git does not have packages/core/data/src/scratch.ts. Add it, or take it away.",
    "packages/core/data/src/find/find.test.ts is a test, so it belongs in test/ and not in src/.",
  ]);
});

test("(S) each thing that must not be in a package is refused when it is put in", async () => {
  const [one] = packed;
  assert.ok(one);
  const faults = {
    ".env.example": "KEY=1",
    "src/data/find/find.test.ts": "",
    "dist/data.js.map": `{"sources":["${root}/packages"]}`,
    "dist/data.js": 'import "@unpublished/schema";',
  };
  for (const [file, text] of Object.entries(faults)) {
    writeFileSync(join(one.folder, file), text);
  }
  assert.deepEqual((await problemsIn(one)).sort(), [
    `${one.name} has the file .env.example, which contents.json does not name.`,
    `${one.name} has the file src/data/find/find.test.ts, which contents.json does not name.`,
    `${one.name}: dist/data.js has a name of the repository: @unpublished.`,
    `${one.name}: dist/data.js.map names a folder of this computer.`,
  ]);
});

test("an app and a plugin that is a package of its own share one framework", () => {
  const plugin = join(modules, "@acme/rioku-frame-bell");
  mkdirSync(plugin, { recursive: true });
  writeFileSync(join(plugin, "package.json"), '{ "type": "module", "exports": "./index.js" }');
  const code =
    'import { Money, defineAction } from "@riokulabs/frame"; export const fails = () => Money.from({ amount: "1", currency: "EUR" }).plus({ amount: "1", currency: "USD" }); export { defineAction };';
  writeFileSync(join(plugin, "index.js"), code);
  const own = `import { AmountError, defineAction } from "@riokulabs/frame"; import * as plugin from "@acme/rioku-frame-bell";
    try { plugin.fails(); } catch (error) { console.log(error instanceof AmountError, plugin.defineAction === defineAction); }`;
  assert.equal(run(own), "true true\n");
});

test("each name of the repository has one outside, and a part of the core gets one that only the package resolves", () => {
  const names = ["sdk", "cli", "testing", "app", "edge-rest", "auth-better", "data", "control-plane"];
  assert.deepEqual(
    names.map((name) => withPublicNames(`"@unpublished/${name}"`)),
    [
      ...['"@riokulabs/frame"', '"@riokulabs/frame"', '"@riokulabs/frame/testing"', '"@riokulabs/frame/app"'],
      ...['"@riokulabs/frame-rest"', '"@riokulabs/frame-auth-better"', '"#ours/data"', '"#ours/control-plane"'],
    ],
  );
});

test("only the addresses that are meant for people can be imported", () => {
  const code = `for (const name of ["", "/testing", "/app", "/telemetry", "/dist/data.js", "/data", "/package.json"]) {
    console.log(name, await import("@riokulabs/frame" + name).then(() => "there", ({ code }) => code));
  }
  console.log(await import("#ours/data").then(() => "there", () => "not there"));`;
  assert.equal(
    run(code),
    ` there\n/testing there\n/app there\n/telemetry there\n${["/dist/data.js", "/data", "/package.json"].map((name) => `${name} ERR_PACKAGE_PATH_NOT_EXPORTED\n`).join("")}not there\n`,
  );
});

test("a program opens an app inside itself, and closes it", () => {
  const folder = join(app, "help-desk");
  mkdirSync(folder);
  writeFileSync(join(folder, "app.config.json"), '{ "app": "helpdesk", "plugins": [] }');
  writeFileSync(join(folder, "package.json"), '{ "type": "module" }');
  writeFileSync(join(folder, ".env"), "APP__CORE__ENVIRONMENT=development\n", { mode: 0o600 });
  execFileSync(process.execPath, [join(frame, "dist/command.js"), "resolve"], { cwd: folder });
  const code = `import { AppError, createApp } from "@riokulabs/frame/app";
  const app = await createApp({ folder: "help-desk" });
  await app.close();
  console.log(await app.listen().catch((error) => error instanceof AppError && error.code));`;
  assert.equal(run(code), "app.closed\n");
  // With an address for its numbers, and without the package that sends them.
  const sends = `import { createApp } from "@riokulabs/frame/app";
  process.env.OTEL_EXPORTER_OTLP_ENDPOINT = "http://127.0.0.1:4318";
  await createApp({ folder: "help-desk" }).catch(({ problems: [{ code, fix }] }) => console.log(code, fix));`;
  assert.match(run(sends), /^telemetry\.missing install it with "npm install @riokulabs\/frame-telemetry"/u);
  // And with it: the two have the same version. Nobody listens at that address, and the app says so at its end.
  const sender = "@riokulabs/frame-telemetry";
  mkdirSync(join(modules, sender));
  const archive = join(place, "packed/riokulabs-frame-telemetry-0.0.0.tgz");
  execFileSync("tar", ["-xf", archive, "-C", join(modules, sender), "--strip-components=1"]);
  for (const name of ["api", "exporter-metrics-otlp-proto", "exporter-trace-otlp-proto", "resources", "sdk-metrics"]) {
    link(`@opentelemetry/${name}`, "packages/public/frame-telemetry");
  }
  const ended = run(`process.env.OTEL_EXPORTER_OTLP_ENDPOINT = "http://127.0.0.1:4318";\n${code}`);
  assert.match(ended, /^app\.closed\nwarning numbers\.not_sent\n/u);
});

test("an error names the file and the line of our TypeScript, and without source maps whole names", () => {
  const code =
    'import { testApp } from "@riokulabs/frame/testing"; await testApp(5 as never).catch(({ stack }) => console.log(stack));';
  const [, file = "", line = ""] = /at openWorld \((.*):(\d+):\d+\)/u.exec(run(code, "--enable-source-maps")) ?? [];
  assert.equal(file, join(frame, "src/testing/app/test-app.ts"));
  assert.match(readFileSync(file, "utf8").split("\n")[Number(line) - 1] ?? "", /resolve\(folder\)/);
  assert.match(run(code), /at openWorld \(.*\/dist\/testing[^/]*\.js:\d+:\d+\)/);
});

test("the command turns source maps on before it loads anything else", () => {
  const hook = `import { getSourceMapsSupport, registerHooks } from "node:module";
    const seen = [];
    registerHooks({ load(url, context, next) {
      if (url.includes("/frame/dist/")) seen.push([url.split("/").at(-1).replace(/-.*/, ""), getSourceMapsSupport()]);
      return next(url, context);
    } });
    process.once("exit", () => process._rawDebug(JSON.stringify(seen.slice(0, 2))));`;
  const flags = ["--import", `data:text/javascript,${encodeURIComponent(hook)}`];
  const { stderr } = spawnSync(process.execPath, [...flags, join(frame, "dist/command.js"), "--help"], {
    encoding: "utf8",
  });
  const [first, second] = JSON.parse(stderr);
  assert.deepEqual([first[0], first[1].enabled], ["command.js", false]);
  assert.deepEqual([second[1].enabled, second[1].nodeModules], [true, true]);
});

test("an app compiles with every check of its types, and a definition leads to our TypeScript", () => {
  assert.equal(existsSync(join(modules, "kysely")), false);
  writeFileSync(
    join(app, "code.ts"),
    'import { defineAction } from "@riokulabs/frame"; import { type App, createApp } from "@riokulabs/frame/app"; import { testApp } from "@riokulabs/frame/testing"; export const all = [defineAction, testApp]; export const open = (folder: string): Promise<App> => createApp({ folder });',
  );
  const compilerOptions = {
    module: "nodenext",
    target: "es2024",
    types: ["node"],
    strict: true,
    noEmit: true,
    skipLibCheck: false,
  };
  writeFileSync(join(app, "tsconfig.json"), JSON.stringify({ compilerOptions, include: ["code.ts"] }));
  const { stdout } = spawnSync(join(root, "node_modules/.bin/tsc"), ["--project", app], { encoding: "utf8" });
  assert.equal(stdout, "");

  const types = join(frame, "types/contracts/define-action.d.ts");
  const lines = readFileSync(types, "utf8").split("\n");
  const at = lines.findIndex((line) => line.includes("function defineAction"));
  const map = new SourceMap(JSON.parse(readFileSync(`${types}.map`, "utf8")));
  const found = map.findEntry(at, lines[at]?.indexOf("defineAction") ?? 0);
  assert.ok("originalSource" in found);
  const source = join(frame, "types/contracts", found.originalSource);
  assert.equal(source, join(frame, "src/contracts/define-action.ts"));
  assert.match(readFileSync(source, "utf8").split("\n")[found.originalLine] ?? "", /function defineAction/);
});
