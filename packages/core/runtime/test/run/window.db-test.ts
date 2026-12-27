// What the window of a developer hears: what has started, and each request.
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "node:net";
import { test } from "node:test";
import { ana, joined, known, secret, started, stranger } from "../support/app-with-rest.ts";
import { get } from "../support/started-app.ts";
import { engine, server } from "../support/watched-server.ts";

/** In place of the pipe to the window, each event is a line of the output. */
const writing = known.replace(
  "await runFor(",
  `const events = { writableLength: 0, on() {}, write(line, done) {
    console.log("told " + line.trim());
    if (line.includes('"app.running"')) console.log("helpdesk is running");
    done();
  } };
  await runFor(`,
);
assert.ok(writing.includes(`code: "auth.required" });`));
const withWindow = writing.replace(`code: "auth.required" });`, `code: "auth.required" }, { events });`);

const toldIn = (output: string) => [...output.matchAll(/^told (.*)$/gmu)].map(([, line = ""]) => JSON.parse(line));

const typed = "zebrafish-7";
const files = {
  "routes/all.ts": `import { route } from "@unpublished/sdk";
    export const hello = route("GET /hello/:name", { from: "anyone", handle: () => ["hi"] });
    export const slow = route("GET /slow", { from: "anyone", async handle() {
      console.log("slow begins");
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      return ["too late"];
    } });`,
};

test("(S) S-103.2: each request is one line with what was asked, by whom and how it went, and no word that was typed", async (t) => {
  const { port, output, said, tell, ended, database, workspace } = await started(t, withWindow, {}, files);
  const member = `member:${await joined(database, workspace, ana, "agent")}`;
  const asks = async (line: string, as?: string, given?: object) => {
    const [method = "", path = ""] = line.split(" ");
    const headers = {
      "X-Typed": typed,
      ...(as && { Authorization: `Bearer ${as}` }),
      ...(given && { "Content-Type": "application/json" }),
    };
    const { body } = await get(port, path, headers, method, given && JSON.stringify(given));
    return body.startsWith("{") ? JSON.parse(body) : {};
  };
  const { id } = await asks("POST /api/v1/tickets", ana, { name: typed });
  await asks(`GET /api/v1/tickets/${id}`, ana);
  await asks(`GET /api/v1/tickets?name=${typed}`, ana);
  await asks(`GET /hello/${typed}`, ana);
  await asks("GET /.ready");
  const { request } = await asks(`GET /${typed}`, ana);
  await asks("GET /api/v1/tickets", stranger);
  await asks("GET /api/v1/tickets");
  const leaver = connect(port, "127.0.0.1", () =>
    leaver.write(`GET /slow HTTP/1.1\r\nHost: localhost:${port}\r\nAuthorization: Bearer ${ana}\r\n\r\n`),
  );
  await said("slow begins\n");
  leaver.destroy();
  await said("GET /slow");
  const noHttp = connect(port, "127.0.0.1", () => noHttp.write(`${typed}\r\n\r\n`));
  assert.match(String(await once(noHttp, "data")), /^HTTP\/1\.1 400 /u);
  await said('"unreadable"');
  tell("SIGTERM");
  await ended;

  const told = toldIn(output.stdout).filter(({ event }) => event === "request.ended");
  assert.deepEqual(
    told.map(({ caller, values: { kind, name, method, status, code, brokenOff, stranger: isStranger } }) => [
      ...[kind, name, method, status, code, brokenOff, isStranger, caller],
    ]),
    [
      ["action", "ticket.create", "POST", 201, undefined, undefined, undefined, member],
      ["record", "ticket", "GET", 200, undefined, undefined, undefined, member],
      ["list", "ticket", "GET", 400, "request.invalid", undefined, undefined, member],
      ["route", "GET /hello/:name", "GET", 200, undefined, undefined, undefined, `user:${ana}`],
      ["no_address", undefined, "GET", 404, "request.unknown_address", undefined, undefined, `user:${ana}`],
      ["plugin", "rest", "GET", 404, "workspace.not_found", undefined, undefined, `user:${stranger}`],
      ["plugin", "rest", "GET", 200, undefined, undefined, true, "nobody"],
      ["route", "GET /slow", "GET", undefined, undefined, true, undefined, `user:${ana}`],
      ["unreadable", undefined, undefined, 400, undefined, undefined, undefined, undefined],
    ],
  );
  assert.equal(told[4].request, request);
  assert.doesNotMatch(told.map((one) => JSON.stringify(one)).join(), new RegExp(typed, "u"));
});

test("(S) S-103.1: the window hears once what has started, with the right versions, and neither a secret nor whose database it is", async (t) => {
  const { output, tell, ended, sendRaw, name, port } = await started(
    t,
    withWindow,
    {},
    {
      "package.json": { type: "module", version: "0.3.0" },
      "hooks/deal.ts": `import { defineHook } from "@unpublished/sdk";
      export const guard = defineHook("app.guard", { on: "crm.deal.close", at: "before", run() {} });`,
    },
  );
  tell("SIGTERM");
  await ended;
  const told = toldIn(output.stdout);
  const { version } = told[1].values;
  const question = {
    postgres: "SELECT current_setting('server_version') AS said",
    mariadb: "SELECT VERSION() AS said",
  };
  const [answer = {}] = await sendRaw(question[engine]);
  assert.match(version, /^\d+\.\d+/u);
  assert.ok(String(answer["said"]).startsWith(version), version);
  assert.deepEqual(told.map(({ event, plugin, values }) => [event, plugin, values]).slice(0, 6), [
    ["start.app", undefined, { app: "helpdesk", version: "0.3.0", framework: "0.0.0", mode: "development" }],
    ["start.database", undefined, { engine, version, targetLeftOut: true }],
    ["start.plugin", "rest", { version: "0.0.0" }],
    ["start.plugin", "spy", { version: "none" }],
    ["start.sign_up_off", undefined, { setting: "core.signUp" }],
    ["start.hook_rests", undefined, { hook: "app.guard", on: "crm.deal.close" }],
  ]);
  assert.deepEqual(
    told.slice(6).map(({ event }) => event),
    ["window.link", "app.running", "stop.begun", "stop.done"],
  );
  const all = JSON.stringify(told).replaceAll(`localhost:${port}`, "");
  for (const hidden of [name, server.password, ...secret, `:${server.port}`]) {
    assert.ok(!all.includes(hidden), hidden);
  }
});
