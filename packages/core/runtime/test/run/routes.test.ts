// The smallest app with a route: no schema, no plugin and no database.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, symlinkSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { pluginApp, program } from "../support/opened-app.ts";

/** Opens the app, and follows the link that it writes for its developer. */
const opened = `const { write } = process.stderr;
  let written = "";
  process.stderr.write = function (text, ...given) {
    written += text;
    return write.call(this, text, ...given);
  };
  const app = await createApp({ folder });
  await app.listen();
  const link = new URL(/http:\\S+\\/\\.try\\/\\S+/u.exec(written)[0]);
  const opened = await fetch(link, { redirect: "manual" });
  const cookie = opened.headers.get("set-cookie").split(";", 1)[0];`;

/** Reports the answer of each address. */
const asking = (addresses: readonly string[]) => `${opened}
  for (const address of ${JSON.stringify(addresses)}) {
    const [path, method] = address.split(" ").reverse();
    const answer = await fetch(link.origin + path, { method, headers: { cookie } });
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

test("no spelling of an address gets past a rule, and those of the framework have none", async () => {
  const folder = await appWithRoutes(`import { around, reply, route } from "@unpublished/sdk";
export const internal = around("GET /internal/*", () => reply("covered", { status: 203 }));
export const others = around("*", () => "not covered");
const open = { from: "anyone", handle: () => "no rule" } as const;
export const [top, list, deep] = [route("GET /:a", open), route("GET /:a/list", open), route("GET /:a/:b/:c/:d", open)];`);
  const addresses = [
    ...[
      "/internal",
      "/internal/list",
      "/internal/a/b/c",
      "/%69nternal/list",
      "/internal/%6Cist",
      "HEAD /internal/list",
    ],
    ...["/internal/", "//internal/list", "/internal%2Flist", "/Internal/list", "/.ready"],
  ];
  const { status, stderr, reports } = await program(asking(addresses), folder);
  assert.equal(status, 0, stderr);
  assert.deepEqual(reports, [
    ...Array.from({ length: 5 }, () => [203, "covered"]),
    [203, ""],
    ...Array.from({ length: 3 }, () => [400, "request.invalid"]),
    [200, "not covered"], // Another address: no route takes capital letters for small ones either.
    [200, "ready"],
  ]);
});

test("the log names a rule that fails, and one that calls next from a timer does not end the app", async () => {
  const folder = await appWithRoutes(`import { around, route } from "@unpublished/sdk";
export const timer = around("/timer", (_, next) => { setTimeout(next, 1); });
export const broken = around("/after/broken", () => { throw new Error("hidden"); });
export const never = route("GET /after/broken", { from: "anyone", handle: () => "never" });
export const late = route("GET /timer", { from: "anyone", handle: () => "never" });
export const after = route("GET /after", { from: "anyone", handle: () => new Promise((goOn) => setTimeout(goOn, 50, "goes on")) });`);
  const { status, stderr, reports } = await program(asking(["/timer", "/after/broken", "/after"]), folder);
  assert.equal(status, 0, stderr);
  assert.deepEqual(reports, [
    [500, "system.unexpected"],
    [500, "system.unexpected"],
    [200, "goes on"],
  ]);
  assert.match(stderr, /The rule around \/timer at the route GET \/timer neither called next nor gave an answer\./u);
  assert.match(
    stderr,
    /The rule around \/after\/broken at the route GET \/after\/broken had an error that nobody caught\./u,
  );
  assert.match(
    stderr,
    /^error app\.not_awaited\n.* the route GET \/timer did not wait for a promise that was rejected\.$/mu,
  );
});

test("(S) routes share what is made once, no secret of it is shown, and it is closed after the last request", async () => {
  const folder = await appWithRoutes(
    `import { route, singleton } from "@unpublished/sdk";
const { events } = globalThis as any;
const secrets = { url: "env:SEARCH_URL" } as const;
export const search = singleton("search", { secrets,
  create: async (given) => { events.push(\`made with \${JSON.stringify(given)}\`); console.log(given);
    return { find: () => given.url.reveal().length }; },
  close: (client) => { events.push(\`closed \${client.find()}\`); } });
export const broken = singleton("broken", { secrets, create: ({ url }) => { throw new Error("no answer from " + url.reveal()); } });
const away = singleton("away", { create: async () => { throw new Error("away"); } });
export { away };
const open = { from: "anyone" } as const;
export const leaves = route("GET /leaves", { ...open, handle({ use }) { void use(away); return "nothing there"; } });
export const find = route("GET /find", { ...open, handle: async ({ use }) => (await use(search)).find() });
export const fails = route("GET /fails", { ...open, handle: ({ use }) => use(broken) });
export const slow = route("GET /slow", { ...open, async handle({ use }) {
  events.push("asked"); await new Promise((goOn) => setTimeout(goOn, 200));
  events.push("answered"); return (await use(search)).find(); } });`,
    { SEARCH_URL: "hunter2.example.com" },
  );
  const { status, stdout, stderr, reports } = await program(
    `globalThis.events = [];
    ${opened}
    const ask = async (path) => { const answer = await fetch(link.origin + path, { headers: { cookie } }); return [answer.status, await answer.text()]; };
    report(await Promise.all([ask("/find"), ask("/find")]));
    report(await ask("/fails"));
    report(await ask("/leaves"));
    const slow = ask("/slow");
    while (!events.includes("asked")) await new Promise((goOn) => setTimeout(goOn, 5));
    await Promise.all([app.close(), slow.then(report)]);
    report(events);`,
    folder,
  );
  assert.equal(status, 0, stderr);
  const [found, failed, left, late, events] = reports as [unknown, [number, string], unknown, unknown, unknown];
  assert.deepEqual(
    [found, failed[0], late],
    [
      [
        [200, "19"],
        [200, "19"],
      ],
      500,
      [200, "19"],
    ],
  );
  // Nobody waited for this one. The app goes on, and says it once.
  assert.deepEqual(left, [200, "nothing there"]);
  assert.equal(stderr.match(/The singleton away had an error that nobody caught/gu)?.length, 1);
  assert.deepEqual(events, ['made with {"url":"[secret]"}', "asked", "answered", "closed 19"]);
  assert.match(stdout, /\{ url: \[secret\] \}/u);
  assert.doesNotMatch([stdout, stderr, failed[1]].join(), /hunter2/u);
});

test("(S) whoever is cut off after the code of a route may have done something is not told to send it again", async () => {
  const folder = await appWithRoutes(`import { around, integer, refuse, route } from "@unpublished/sdk";
const hang = () => { (globalThis as any).arrived += 1; return new Promise<never>(() => {}); };
export const early = around("/early", hang);
export const held = around("/held/*", async (_, next) => { await next(); await hang(); });
const open = { from: "anyone" } as const;
export const [runs, reads, never] = [route("POST /runs", { ...open, handle: hang }), route("GET /runs", { ...open, handle: hang }),
  route("POST /early", { ...open, handle: () => "never" })];
export const threw = route("POST /held/threw", { ...open, handle() { throw new Error("no"); } });
export const refused = route("POST /held/refused", { ...open, handle: () => refuse("No.") });
export const answered = route("POST /held/answered", { ...open, query: { page: integer() }, handle: () => "done" });`);
  const unknown = ["system.outcome_unknown", false, null];
  const busy = ["system.busy", true, "1"];
  const cases = [
    ["POST /runs", unknown],
    ["POST /runs", unknown, { "idempotency-key": "a" }],
    ["POST /held/threw", unknown],
    ["POST /held/refused", unknown],
    ["POST /held/answered", unknown],
    ["POST /held/answered?page=wrong", busy], // None of its code has run.
    ["POST /early", busy],
    ["GET /runs", busy],
  ] as const;
  const { status, stderr, reports } = await program(
    `globalThis.arrived = 0;
    ${opened}
    const answers = ${JSON.stringify(cases)}.map(async ([line, , headers]) => {
      const [method, path] = line.split(" ");
      const answer = await fetch(link.origin + path, { method, headers: { cookie, ...headers } });
      const { code, retry } = await answer.json();
      return [line, code, retry, answer.headers.get("retry-after")];
    });
    while (globalThis.arrived < answers.length) await new Promise((goOn) => setTimeout(goOn, 5));
    process.emit("SIGTERM");
    process.emit("SIGTERM"); // The second one waits for nothing that still runs.
    report(await Promise.all(answers));
    await app.close();`,
    folder,
  );
  assert.equal(status, 0, stderr);
  assert.deepEqual(reports, [cases.map(([line, expected]) => [line, ...expected])]);
  // Once for all of them, and without an address.
  const cut = stderr.split("warning server.broken_off\n").slice(1);
  assert.equal(cut.length, 1, stderr);
  assert.match(cut.join(), /^ {2}8 requests had no more time and were broken off\.\n {2}Fix: /u);
});

test("an open route answers as often as its limit says, and HEAD counts with GET", async () => {
  const folder = await appWithRoutes(`import { route } from "@unpublished/sdk";
export const rare = route("GET /rare", { from: "anyone", limit: "2 per hour", handle: () => "yes" });
export const other = route("GET /other", { from: "anyone", handle: () => "other" });`);
  const { status, stderr, reports } = await program(asking(["/rare", "HEAD /rare", "/rare", "/other"]), folder);
  assert.equal(status, 0, stderr);
  assert.deepEqual(reports, [
    [200, "yes"],
    [200, ""],
    [429, "limit.exceeded"],
    [200, "other"],
  ]);
});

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
  assert.match(
    stderr,
    /The route GET \/circle returned a value that cannot be written as JSON\. It was in the request [0-9a-f]{32}\.\n(?: {2}Where: .*\n)? {2}Fix: return texts, /u,
  );
});

test("a route passes on what another server answered, and the log says why an answer cannot be sent", async (t) => {
  const other = createServer((_, response) => {
    response.writeHead(203, {
      ...{ "content-type": "text/plain", "content-encoding": "gzip", "access-control-allow-origin": "*" },
      ...{ "alt-svc": 'h3="other.example:443"', "x-from": "other" },
    });
    response.end(gzipSync("from there"));
  }).listen(0, "127.0.0.1");
  t.after(() => other.close());
  await once(other, "listening");
  const { port } = other.address() as AddressInfo;
  const folder = await appWithRoutes(`import { html, reply, route } from "@unpublished/sdk";
export const far = route("GET /far", { from: "anyone", handle: () => fetch("http://127.0.0.1:${port}") });
export const away = route("GET /away", { from: "anyone", handle: () => fetch("http://nobody.invalid/kim@example.com") });
export const part = route("GET /part", { from: "anyone", handle: () => ({ part: html\`<b>\${"<"}</b>\` }) });
export const broken = route("GET /broken", {
  from: "anyone",
  handle: () => new Response(new ReadableStream({ pull: (pieces) => pieces.error(new Error("no")) })),
});
export const status = route("GET /status", { from: "anyone", handle: () => reply("x", { status: 99 }) });
export const size = route("GET /size", { from: "anyone", handle: () => reply("x", { headers: { "content-length": "7" } }) });
export const open = route("GET /open", { from: "anyone", handle: () => new Response("x", { headers: { "access-control-allow-origin": "*" } }) });`);
  const { status, stderr, reports } = await program(
    asking(["/far", "/part", "/status", "/size", "/open", "/broken", "/away"]),
    folder,
  );
  const failed = [500, "system.unexpected"];
  assert.equal(status, 0, stderr);
  assert.deepEqual(reports, [
    [203, "from there"],
    [200, '{"part":"<b>&lt;</b>"}'],
    failed,
    failed,
    failed,
    failed,
    failed,
  ]);
  assert.match(
    stderr,
    /The route GET \/status gave an answer whose status is no whole number from 200 to 599\. It was in the request [0-9a-f]{32}\.\n(?: {2}Where: .*\n)? {2}Fix: /u,
  );
  assert.match(
    stderr,
    /The route GET \/size gave an answer with the header content-length\. It was in the request [0-9a-f]{32}\.\n(?: {2}Where: .*\n)? {2}Fix: /u,
  );
  assert.match(stderr, /The route GET \/open gave an answer with a header that begins with access-control-\./u);
  assert.match(stderr, /The route GET \/broken had an error that nobody caught/u);
  assert.match(
    stderr,
    /The route GET \/away had .*\. A server that it asked was not reached: its name is not known\..*\n {2}Where: routes\/hello\.ts:/u,
  );
  assert.doesNotMatch(stderr, /The server had an error|kim@example/u);
});

test("two routes that fail at the same moment are each named with the number of their own answer", async () => {
  const folder = await appWithRoutes(`import { route } from "@unpublished/sdk";
let goOn = () => {};
const both = new Promise<void>((resolve) => { goOn = resolve; });
export const left = route("GET /left", { from: "anyone", async handle() { await both; throw new Error("no"); } });
export const right = route("GET /right", { from: "anyone", async handle() { goOn(); await both; throw new Error("too late", { cause: new Error("the train") }); } });`);
  const { status, stderr, reports } = await program(
    `${opened}
    const ask = async (path) => (await (await fetch(link.origin + path, { headers: { cookie } })).json()).request;
    const left = ask("/left");
    report(await Promise.all([left, ask("/right")]));
    await app.close();`,
    folder,
  );
  assert.equal(status, 0, stderr);
  const told = ["left", "right"].map(
    (name) => new RegExp(`route GET /${name} had .* in the request ([0-9a-f]{32})\\.`, "u").exec(stderr)?.[1],
  );
  assert.deepEqual(told, reports[0]);
  assert.notEqual(told[0], told[1]);
  assert.match(
    stderr,
    /route GET \/right had .*\n(?: {2}(?:Where|Fix): .*\n)+ {2}The error says: too late\n {2}Its cause says: the train\n/u,
  );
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
