import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { LoadedApp } from "@unpublished/contracts";
import { loadApp, lockApp } from "@unpublished/kernel";
import { development } from "../support/environments.ts";
import { newFolder, writeFiles } from "../support/plugin-folders.ts";

declare module "@unpublished/contracts" {
  interface Capabilities {
    "load.notify": { send: { input: { to: string }; output: { text: string } } };
  }
}

const provides = { "load.notify": "1.0.0" };
const requires = { "load.notify": "^1.0" };
const providers = { "load.notify": "mail-b" };

const configure = (app: string, config: object) =>
  writeFiles(app, { "app.config.json": JSON.stringify({ app: "helpdesk", ...config }) });

/** Installs a plugin that writes the file `ran` when its code runs, and gives its folder. */
function install(app: string, name: string, manifest: object = {}, code = ""): string {
  const folder = join(app, "node_modules", name);
  writeFiles(folder, {
    "package.json": '{ "type": "module" }',
    "plugin.manifest.json": JSON.stringify({ format: 1, key: name, module: "./index.js", ...manifest }),
    "index.js": `import { writeFileSync } from "node:fs";
      writeFileSync(new URL("ran", import.meta.url), "");
      ${code}
      export default { key: ${JSON.stringify(name)}, ...${JSON.stringify(manifest)}, ...services };`,
  });
  return folder;
}
const noServices = "const services = {};";
const mailCode = (name: string) =>
  `const services = { services: { "load.notify": { send: async (_, { to }) => ({ text: "${name} to " + to }) } } };`;

const installMail = (app: string, name: string) => install(app, name, { provides }, mailCode(name));
const ran = (folder: string) => existsSync(join(folder, "ran"));

/** The app of the RFC: two plugins that send mail, and one that needs one of them. Its key is not the name of its package. */
function helpdesk(plugins = ["survey", "mail-b", "mail-a"]) {
  const app = newFolder("app");
  configure(app, { plugins, providers });
  const [mailA, mailB] = [installMail(app, "mail-a"), installMail(app, "mail-b")];
  return { app, mailA, mailB, survey: install(app, "survey", { key: "csat", requires }, noServices) };
}

/** Only an app that is what its lock file records is loaded. */
async function lockAndLoad(app: string) {
  await lockApp(app);
  return loadApp(app, development);
}

async function loaded(app: string): Promise<LoadedApp> {
  const result = await lockAndLoad(app);
  assert.ok(result.ok, JSON.stringify(result));
  return result.app;
}

const withoutCode = ({ code: _, ...plugin }: LoadedApp["plugins"][number]) => plugin;

test("S-011.2 a step begins only when the one before it has no problem", async () => {
  const badKey = { key: "Survey" };
  const badModule = { module: "./../survey/index.js" };
  const throws = `${noServices} throw new Error("x");`;
  const cases: [config: object, manifest: object, codes: string[]][] = [
    [{ provider: {} }, { ...badKey, ...badModule, requires }, ["app.invalid_config"]],
    [{}, { ...badKey, ...badModule, requires }, ["plugin.missing_capability"]],
    [{}, badKey, ["plugin.invalid_manifest"]],
    [{}, badModule, ["plugin.invalid_manifest"]],
  ];
  for (const [config, manifest, codes] of cases) {
    const app = newFolder("app");
    configure(app, { plugins: ["a", "survey", "z"], ...config });
    const folders = [
      install(app, "a", {}, noServices),
      install(app, "survey", manifest, throws),
      install(app, "z", {}, noServices),
    ];
    const result = await lockAndLoad(app);
    assert.deepEqual(Object.keys(result), ["ok", "problems"]);
    assert.deepEqual(result.ok ? [] : result.problems.map(({ code }) => code), codes);
    assert.deepEqual(folders.map(ran), [false, false, false]);
  }
});

test("S-011.3 gives the whole app, and a call reaches the chosen provider", async () => {
  const { app, mailA, mailB, survey } = helpdesk();
  const other = install(app, "other", {}, noServices);
  const { contextOf, core: _, holdsSecret: _h, ...all } = await loaded(app);
  const rest = { ...all, plugins: all.plugins.map(withoutCode) };
  assert.deepEqual(
    all.plugins.map(({ code }) => code.key),
    ["mail-a", "mail-b", "csat"],
  );
  assert.deepEqual(rest, {
    config: { app: "helpdesk", plugins: ["survey", "mail-b", "mail-a"], providers },
    resolution: {
      capabilities: [{ name: "load.notify", provider: "mail-b", version: "1.0.0" }],
      needs: [{ capability: "load.notify", plugin: "survey", range: "^1.0" }],
    },
    plugins: [
      { name: "mail-a", key: "mail-a", folder: mailA },
      { name: "mail-b", key: "mail-b", folder: mailB },
      { name: "survey", key: "csat", folder: survey },
    ],
    mode: { mode: "development" },
    // Of [["core","bodyLimit",1048576],["core","databaseConnections",10],["core","databaseTls",true],["core","environment","development"],["core","failuresPerNetwork",100],["core","host","127.0.0.1"],["core","port",3000],["core","proxies",[]],["core","signUp",false],["core","signUpsPerNetwork",5],["core","workspaceHeader",false]]
    settingsMark: "cd92c696b42b",
    folder: app,
  });
  assert.deepEqual(await contextOf("survey").use("load.notify").send({ to: "kim" }), { text: "mail-b to kim" });
  // Also the provider that was not chosen, and none that is only installed.
  assert.deepEqual([mailA, mailB, survey, other].map(ran), [true, true, true, false]);
});

test("S-014.1 gives the plugins in their start order", async () => {
  const { app } = helpdesk(["alerts", "mail-a", "mail-b"]);
  install(app, "alerts", { requires }, noServices);
  assert.deepEqual(
    (await loaded(app)).plugins.map(({ name }) => name),
    ["mail-a", "mail-b", "alerts"],
  );
});

test("RFC 36 rule 24: a plugin that answers requests stands there with its addresses", async () => {
  const app = newFolder("app");
  configure(app, { plugins: ["ping", "quiet"] });
  const ping = install(app, "ping", { answers: ["/api/ping", "/ping"] });
  writeFiles(ping, { "index.js": 'export default { key: "ping", answer() {} };' });
  install(app, "quiet", {}, noServices);
  const found = (await loaded(app)).plugins.map((plugin) => [plugin.key, "answers" in plugin && plugin.answers]);
  assert.deepEqual(found, [
    ["ping", ["/api/ping", "/ping"]],
    ["quiet", false],
  ]);
});

test("S-011.3 stays in the folder of the app when the current folder changes during the load", async () => {
  const { app, mailA } = helpdesk(["mail-a", "mail-b"]);
  await lockApp(app);
  const before = process.cwd();
  try {
    process.chdir(app);
    const loading = loadApp(".", development);
    process.chdir(newFolder());
    const result = await loading;
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(result.app.plugins[0]?.folder, mailA);
  } finally {
    process.chdir(before);
  }
});

test("S-011.2 runs the copy whose manifest was read", async () => {
  const app = newFolder("above/app");
  configure(app, { plugins: ["mail-a"] });
  const near = installMail(app, "mail-a");
  const above = installMail(join(app, ".."), "mail-a");
  assert.deepEqual((await loaded(app)).plugins.map(withoutCode), [{ name: "mail-a", key: "mail-a", folder: near }]);
  assert.deepEqual([near, above].map(ran), [true, false]);
});

test("S-011.3 gives the same for every order of the plugins, except in config and in places", async () => {
  const { app } = helpdesk();
  const { contextOf: _, core: _c, holdsSecret: _h, config, ...expected } = await loaded(app);
  for (const plugins of [
    ["survey", "mail-a", "mail-b"],
    ["mail-a", "survey", "mail-b"],
    ["mail-a", "mail-b", "survey"],
    ["mail-b", "survey", "mail-a"],
    ["mail-b", "mail-a", "survey"],
  ]) {
    configure(app, { plugins, providers });
    const { contextOf: __, core: _d, holdsSecret: _i, ...result } = await loaded(app);
    assert.deepEqual(result, { ...expected, config: { ...config, plugins } });
  }
  configure(app, { plugins: ["mail-a", "mail-b", "../x"], providers });
  const result = await lockAndLoad(app);
  assert.deepEqual(result.ok ? [] : result.problems.map(({ where }) => where), [["app.config.json: plugins[2]"]]);
});

test("S-011.3 reports all problems of loading in one run, for every order of the plugins", async () => {
  const app = newFolder("app");
  install(app, "a", {}, `${noServices} throw new Error("x");`);
  install(app, "b", {}, 'const services = { key: "other" };');
  install(app, "c", { provides }, 'const services = { provides: { "load.notify": "1.0.1" }, subscribes: {} };');
  const expected = [
    ["plugin.load_failed", "a: ./index.js"],
    ["plugin.manifest_mismatch", "b: key"],
    ["plugin.manifest_mismatch", 'c: provides["load.notify"]'],
    ["plugin.manifest_mismatch", 'c: provides["load.notify"]'],
    ["plugin.manifest_mismatch", "c: subscribes"],
  ];
  for (const plugins of ["abc", "acb", "bac", "bca", "cab", "cba"].map((order) => [...order])) {
    configure(app, { plugins });
    const result = await lockAndLoad(app);
    assert.deepEqual(result.ok ? [] : result.problems.map(({ code, where }) => [code, where[0]]), expected);
  }
});

test("S-011.3 connects no plugin when the code of one differs from its manifest", async () => {
  const app = newFolder("app");
  configure(app, { plugins: ["mail-a", "survey"] });
  install(app, "mail-a", { provides }, 'const services = { services: { "load.notify": null } };');
  install(app, "survey", { requires }, noServices);
  const result = await lockAndLoad(app);
  assert.deepEqual(Object.keys(result), ["ok", "problems"]);
  assert.deepEqual(result.ok ? [] : result.problems.map(({ code, where }) => [code, ...where]), [
    ["plugin.manifest_mismatch", 'mail-a: provides["load.notify"]'],
  ]);
});

test("S-011.3 leaves no listener behind, with an app and without", async () => {
  const listeners = () =>
    ["uncaughtException", "unhandledRejection", "exit"].map((name) => process.listenerCount(name));
  const before = listeners();
  await loaded(helpdesk().app);
  const app = newFolder("app");
  configure(app, { plugins: ["survey"] });
  install(app, "survey", {}, `${noServices} throw new Error("x");`);
  const result = await lockAndLoad(app);
  assert.deepEqual(Object.keys(result), ["ok", "problems"]);
  assert.deepEqual(result.ok ? [] : result.problems.map(({ message }) => message), ["survey says: x"]);
  assert.deepEqual(listeners(), before);
});
