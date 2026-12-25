// The smallest app with a route: no schema, no plugin and no database.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pluginApp, program } from "../support/opened-app.ts";

/** Opens the app, follows the link that it writes for its developer, and reports the answer of each address. */
const asking = (addresses: readonly string[]) => `const fs = (await import("node:fs")).default;
  const { syncBuiltinESMExports } = await import("node:module");
  const { writeSync } = fs;
  let written = "";
  fs.writeSync = (output, bytes, from) => {
    written += Buffer.from(bytes).subarray(from).toString();
    return writeSync(output, bytes, from);
  };
  syncBuiltinESMExports();
  const app = await createApp({ folder });
  await app.listen();
  const link = new URL(/http:\\S+\\/\\.try\\/\\S+/u.exec(written)[0]);
  const opened = await fetch(link, { redirect: "manual" });
  const cookie = opened.headers.get("set-cookie").split(";", 1)[0];
  for (const address of ${JSON.stringify(addresses)}) {
    const answer = await fetch(new URL(address, link), { headers: { cookie } });
    const body = await answer.text();
    report([answer.status, answer.ok ? body : JSON.parse(body).code]);
  }
  await app.close();`;

/** An app without plugins, with these routes. */
async function appWithRoutes(code: string, settings: Readonly<Record<string, string>> = {}): Promise<string> {
  const { folder } = await pluginApp({ plugins: {}, settings, files: { "routes/hello.ts": code } });
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(join(import.meta.dirname, "../../../../public/sdk"), join(folder, "node_modules/@unpublished/sdk"));
  return folder;
}

test("a route of one line answers in an app without a schema and without a database", async () => {
  const folder = await appWithRoutes(`import { integer, route } from "@unpublished/sdk";
export const hello = route("GET /hello/:name", { from: "anyone", handle: ({ params }) => \`Hello \${params.name}\` });
export const search = route("GET /search", { from: "anyone", query: { page: integer() }, handle: ({ query }) => query });
export const members = route("GET /members", { handle: () => "never" });
export const reads = route("GET /reads", { from: "anyone", handle: ({ data }) => (data as any)["core.member"].find({}) });
export const circle = route("GET /circle", { from: "anyone", handle() { const one: any = {}; one.self = one; return one; } });`);
  const addresses = [
    "/hello/Ana",
    "/hello/%3Cb%3E",
    "/search?page=2",
    "/search?page=two",
    "/members",
    "/reads",
    "/circle",
  ];
  const { status, stderr, reports } = await program(asking(addresses), folder);
  assert.equal(status, 0, stderr);
  assert.deepEqual(reports, [
    [200, "Hello Ana"],
    [200, "Hello <b>"],
    [200, '{"page":2}'],
    [422, "input.invalid"],
    [401, "auth.required"],
    [403, "access.denied"],
    [500, "system.unexpected"],
  ]);
  assert.match(
    stderr,
    /^warning route\.open\n {2}Anybody can call .*: GET \/circle, GET \/hello\/:name, .*\n {2}Where: routes\/hello\.ts$/mu,
  );
  assert.match(
    stderr,
    /The route GET \/reads is open to anybody and asked for records, .*\n {2}Where: routes\/hello\.ts:\d+:\d+\n {2}Fix: add runsAs /u,
  );
  assert.match(stderr, /The route GET \/circle had an error that nobody caught\./u);
});

test("(S) a route that fails is named by its file when a secret stands in its address", async () => {
  const key = "Zq7vNp2x8RwLk4HsTb9mXc3yKd6fJs1gZq7vNp2x8Rw";
  const folder = await appWithRoutes(
    `import { route } from "@unpublished/sdk";
export const hook = route("GET /hook/${key}", { from: "anyone", handle() { throw new Error("no"); } });`,
    { APP__CORE__APP_KEY: "env:KEY_OF_THE_APP", KEY_OF_THE_APP: key },
  );
  const { status, stdout, stderr, reports } = await program(asking([`/hook/${key}`]), folder);
  assert.deepEqual([status, reports], [0, [[500, "system.unexpected"]]], stderr);
  assert.match(stderr, /The route in routes\/hello\.ts had an error that nobody caught\./u);
  assert.equal(`${stdout}${stderr}`.includes(key), false);
});

test("around createApp, a promise that a request lost ends nothing, and any other ends the program as without us", async () => {
  const folder = await appWithRoutes(`import { route } from "@unpublished/sdk";
export const lost = route("GET /lost", { from: "anyone", handle() {
  void new Promise((goOn) => Object.assign(globalThis, { afterClose: goOn })).then(() => { throw new Error("late"); });
  void (async () => { throw new Error("lost"); })();
  return "sent";
} });`);
  const code = (listener: string) => `${asking(["/lost"])}
    globalThis.afterClose();
    globalThis[Symbol.for("frame.requests.1")].push({ rejected: (error) => error === "of another copy", handled() {} });
    void Promise.reject("of another copy");
    const turn = () => new Promise((goOn) => setTimeout(goOn, 20));
    await turn();
    report("goes on");
    ${listener}
    void Promise.reject(new Error("of nobody"));
    await turn();
    report("goes on");`;
  const alone = await program(code(""), folder);
  assert.deepEqual([alone.status, alone.reports], [1, [[200, "sent"], "goes on"]], alone.stderr);
  assert.match(alone.stderr, /Error: of nobody\n/u);
  assert.equal(alone.stderr.split("the route GET /lost did not wait for a promise that was rejected.").length, 3);
  const heard = await program(code('process.on("unhandledRejection", () => {});'), folder);
  assert.deepEqual([heard.status, heard.reports], [0, [[200, "sent"], "goes on", "goes on"]], heard.stderr);
});
