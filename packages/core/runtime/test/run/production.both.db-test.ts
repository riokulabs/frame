// An app that answers in production, as a process of its own (RFC 47 rules 1, 2 and 4, RFC 36 rules 1 to 3 and 5).
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { numbersIn, partsIn, type SentPart } from "../../../../../tests/shared/numbers-sent.ts";
import { ana, codeOf, fromOutside, joined, known, secret, started } from "../support/app-with-rest.ts";
import { appWith, example, migrated, production } from "../support/example-app.ts";
import { addressFor, connected, freePort, get, run } from "../support/started-app.ts";

const versioned = { "package.json": { type: "module", version: "2027.1.3" } };
const inProduction = { ...production, APP__CORE__ENVIRONMENT: "production" };

const readiness = async (port: number) => Object.values(await get(port, "/.ready")).slice(0, 2);
/** With REST, and somebody who may open tickets. */
async function restInProduction(t: TestContext, script = known) {
  const app = await started(t, script, { ...inProduction, LEAKED: secret.join("") }, versioned);
  return { ...app, member: await joined(app.database, app.workspace, ana, "agent") };
}

test("(S) RFC 36 rule 1: it listens at core.host alone", async (t) => {
  const { port } = await restInProduction(t);
  assert.equal(await connected("127.0.0.1", port), "connected");
  const others = Object.values(networkInterfaces())
    .flatMap((all) => all ?? [])
    .filter(({ family, internal }) => family === "IPv4" && !internal)
    .map(({ address }) => address);
  for (const address of ["127.0.0.2", ...others]) {
    assert.equal(await connected(address, port), "ECONNREFUSED", address);
  }
  assert.notEqual(await connected("::1", port), "connected");
});

test("(S) no text of an error is in an answer or in the window, and nothing from outside says who asks", async (t) => {
  const { send, output } = await restInProduction(t);
  const answer = await send("POST", "/api/v1/tickets/leak", { as: ana });
  assert.deepEqual(codeOf(answer), [500, "action.failed"]);
  const everywhere = [answer.body, JSON.stringify(answer.headers), output.stdout, output.stderr].join("\n");
  for (const hidden of [...secret, "Cannot connect"]) {
    assert.equal(everywhere.includes(hidden), false, hidden);
  }
  const outside = await restInProduction(t, fromOutside);
  assert.deepEqual(codeOf(await outside.send("GET", "/api/v1/tickets", { as: ana })), [401, "auth.required"]);
});

// It takes 5 seconds: whoever sends the requests has to learn first that the app stops (RFC 36 rule 37).
test("told to stop while a request runs, it says so, the answer arrives, and the port is free", async (t) => {
  const { send, member, rows, said, tell, ended, port, output } = await restInProduction(t);
  const answer = send("POST", "/api/v1/tickets/linger", { as: ana });
  await said("waiting\n");
  tell("SIGTERM");
  while ((await readiness(port))[0] === 200) {
    // The signal is on its way.
  }
  assert.deepEqual(await readiness(port), [503, "not ready"]);
  tell("goOn");
  assert.equal((await answer).status, 204);
  assert.deepEqual((await rows()).tickets, [{ name: "Slow", by: member }]);
  assert.equal((await ended).status, 0);
  assert.equal(await connected("127.0.0.1", port), "ECONNREFUSED");
  const lines = output.stdout.split("\n").filter((line) => line.startsWith("{"));
  const entries = lines.map((line) => {
    const { event, plugin, values = {} } = JSON.parse(line);
    const { milliseconds: _, ...same } = values; // The time that the start took.
    return [event, ...(plugin === undefined ? [] : [plugin]), ...Object.values(same)];
  });
  const version = /"engine":"postgres","version":"([\d.]+)"/u.exec(output.stdout)?.[1];
  assert.deepEqual(entries, [
    ["server.listening", port],
    ["start.app", "helpdesk", "2027.1.3", "0.0.0", "production"],
    ["start.database", "postgres", version],
    ["start.plugin", "rest", "0.0.0"],
    ["start.plugin", "spy", "none"],
    ["start.sign_up_off", "core.signUp"],
    ["app.running"],
    ["stop.begun", 1],
    ["stop.done"],
  ]);
});

test("four processes share the connections that were set, and each has one more for its signs of life", async (t) => {
  const app = await migrated(await appWith({ ...example, ...versioned }));
  const { variables, sendRaw } = await addressFor(t, app);
  const program = join(import.meta.dirname, "../../../../../tests/run-app/program.ts");
  // Each process begins with the same file, so there has to be one.
  const script = `process.execArgv.length = 0; process.argv.splice(1, 0, ${JSON.stringify(program)}); await import(process.argv[1]);`;
  const more = { APP__CORE__PROCESSES: "4", APP__CORE__DATABASE_CONNECTIONS: "42", APP__CORE__JOB_PLACES: "6" };
  const { said } = run(t, app, await freePort(), { ...inProduction, ...variables, ...more }, script);
  await said('"event":"processes.running"');
  const rows = await sendRaw("SELECT name, connections FROM sys_process ORDER BY name");
  const name = hostname();
  assert.deepEqual(
    rows.map((row) => [row["name"], Number(row["connections"])]),
    [
      [`${name}/1`, 12],
      [`${name}/2`, 12],
      [`${name}/3`, 11],
      [`${name}/4`, 11],
    ],
  );
});

/** It writes to the log in every place where code of an app runs. */
const logsEverywhere = {
  ...versioned,
  "features/pay.ts": `import { around, defineAction, defineHook, job, route, service, shown, singleton } from "@unpublished/sdk";
    export const client = singleton("client", { create({ log }) { log.info("singleton is made"); return {}; } });
    export const counting = service("counting", ({ log, use }) => ({
      count() { use(client); log.info("service counts", { count: 2 }); } }));
    export const tell = job("ticket.tell", { run({ log }) { log.info("job runs"); } });
    export const rule = around("/pay/*", async ({ log }, next) => { log.info("rule begins"); await next(); });
    export const note = defineHook("app.note", { on: "ticket.pay", at: "before", async run({ log }) { log.info("hook looks"); } });
    export const pay = defineAction("ticket.pay", { summary: "A test", input: {}, output: {}, risk: "low", writes: [],
      async run({ log, later, use }) { use(counting).count(); log.info("action runs"); later(tell, {}); return {}; } });
    export const paying = route("POST /pay/:name", { action: "ticket.paying", writes: [], calls: ["ticket.pay"],
      async handle({ params, log, run }) {
        log.warn("route begins", { status: params.name as never, to: shown(params.name) });
        log.info(("paid by " + params.name) as never);
        await run("ticket.pay", {});
      } });`,
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    export const agent = defineRole("agent", { grants: [allow("ticket.pay"), allow("ticket.paying")] });`,
};

test("(S) S-057.4 in production, each line that the app logs has its text, and the number of its request", async (t) => {
  const app = await started(t, known, { ...inProduction, LEAKED: secret.join("") }, logsEverywhere);
  const member = await joined(app.database, app.workspace, ana, "agent");
  const { status, body } = await app.send("POST", "/pay/zebrafish", { as: ana });
  assert.equal(status, 204, body);
  await app.said("job runs");
  const all = app.output.stdout.split("\n").filter((line) => line.includes('"app.log"'));
  const entries = all.map((line) => JSON.parse(line));
  const [{ request }] = entries;
  assert.match(request, /^[0-9a-f]{32}$/u);
  const whose = [request, app.workspace, `member:${member}`];
  assert.deepEqual(
    entries.map((one) => [one.text ?? one.at, one.request, one.workspace, one.caller]),
    [
      ["rule begins", ...whose],
      ["route begins", ...whose],
      ["features/pay.ts:13:13", ...whose],
      ["hook looks", ...whose],
      ["singleton is made", undefined, undefined, undefined], // It belongs to no request.
      ["service counts", ...whose],
      ["action runs", ...whose],
      ["job runs", ...whose],
    ],
  );
  assert.match(entries.at(-1).run, /^[0-9a-f]{32}$/u); // A second try of the job would have another one.
  const { values, shown, leftOut } = entries[1];
  assert.deepEqual([values, shown, leftOut], [{ to: "zebrafish" }, ["to"], 1]);
});

const typed = "zebrafish-token";
const slowRoutes = {
  "routes/slow.ts": `import { route } from "@unpublished/sdk";
    export const waits = route("GET /waits/:token", { from: "anyone", handle({ params, measure }) {
      const name = params.token === "b" ? "mail company" : \`mail \${params.token}\`;
      return measure(name as "mail", () => new Promise((goOn) => setTimeout(() => goOn(["waited"]), 600))); } });
    export const computes = route("GET /computes", { from: "anyone", handle() {
      const until = performance.now() + 600; while (performance.now() < until); return ["computed"]; } });
    export const asks = route("GET /asks", { async handle({ data }) {
      await Promise.all([data.ticket!.find({}), data.ticket!.count()]); return ["asked"]; } });`,
};
interface Line {
  readonly request: string;
  readonly caller?: string;
  readonly values: Readonly<Record<string, number | string>>;
}

test("(S) S-057.1 each slow request names where its time went, and nothing of an address that holds a secret", async (t) => {
  const { port, send, output, said, database, workspace, holdAt } = await started(
    t,
    known,
    { ...inProduction, APP__CORE__SLOW_MS: "500", LEAKED: secret.join("") },
    slowRoutes,
  );
  const member = await joined(database, workspace, ana, "agent");
  // The answer of the database is kept back, so the time of this one is in its statements.
  const held = holdAt("ticket");
  const asked = send("GET", "/asks", { as: ana });
  const letGo = await held;
  await setTimeout(700);
  letGo();
  assert.equal((await asked).status, 200);
  // Two at once: each has its own parts.
  await Promise.all([send("GET", `/waits/${typed}`), send("GET", "/waits/b")]);
  await send("GET", "/computes");
  // Whoever sends slowly makes no request slow.
  const slowly = httpRequest({ port, host: "127.0.0.1", method: "POST", path: "/api/v1/tickets", agent: false });
  slowly.setHeader("Authorization", `Bearer ${ana}`).setHeader("Content-Type", "application/json").write('{"name":');
  await setTimeout(700);
  slowly.end('"Slow"}');
  const [answer] = await once(slowly, "response");
  answer.resume();
  await said('"GET /computes"');
  const lines = output.stdout.split("\n").filter((line) => line.includes('"request.slow"'));
  const all = lines.map((line) => JSON.parse(line) as Line);
  for (const { values } of all) {
    const { ms, waited, database: inDatabase, measured, rest } = values as Readonly<Record<string, number>>;
    assert.equal(ms, (waited ?? 0) + (inDatabase ?? 0) + (measured ?? 0) + (rest ?? 0));
  }
  const most = all.map(({ values: { route, database: inDatabase, measured, longest, rest, busy } }) => [
    route,
    Number(inDatabase) >= 500
      ? "database"
      : Number(measured) >= 500
        ? longest
        : Number(rest) >= 500
          ? "rest"
          : "nothing",
    Number(busy) >= 500,
  ]);
  assert.deepEqual(most, [
    ["GET /asks", "database", false],
    ["GET /waits/:token", "other", false],
    ["GET /waits/:token", "mail company", false],
    ["GET /computes", "rest", true],
  ]);
  assert.deepEqual([all[0]?.values["questions"], all[0]?.caller], [2, `member:${member}`]);
  assert.equal(lines.join().includes(typed), false);
});

const withJob = {
  ...slowRoutes,
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    export const agent = defineRole("agent", { grants: ["ticket.create", "ticket.read", "ticket.leak", "ticket.begin"].map((right) => allow(right)) });`,
  "jobs/remind.ts": `import { job, route } from "@unpublished/sdk";
    export const remind = job("ticket.remind", { run: async () => { console.log("reminded"); } });
    export const begin = route("POST /remind", {
      writes: [], action: "ticket.begin", handle: async ({ later, measure }) => {
        await measure("planning", () => later(remind, {})); return []; } });`,
};

/** It sends back the key that it got, as some tools do. */
async function collectorFor(t: TestContext, key = "") {
  const got: { readonly key: string | undefined; readonly body: Buffer }[] = [];
  const collector = createServer(async (incoming, response) => {
    got.push({ key: incoming.headers["api-key"] as string | undefined, body: Buffer.concat(await incoming.toArray()) });
    response.writeHead(400).end(`refused: ${key}`);
  });
  await once(collector.listen(0, "127.0.0.1"), "listening");
  t.after(() => collector.close());
  return { address: `http://127.0.0.1:${(collector.address() as AddressInfo).port}`, got };
}

test("(S) S-057.3 the numbers of an app arrive exactly, without its key, a company, a person or what was typed, and with telemetry off nothing leaves", async (t) => {
  const key = "key-for-the-tool";
  const { address, got } = await collectorFor(t, key);
  const run = async (more: Readonly<Record<string, string>>) => {
    const variables = {
      OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: address,
      OTEL_EXPORTER_OTLP_HEADERS: `api-key=${key}`,
      ...more,
    };
    const app = await started(t, known, { ...inProduction, ...variables }, withJob);
    const member = await joined(app.database, app.workspace, ana, "agent");
    await app.send("GET", `/waits/${typed}`);
    for (const name of ["zebra one", "zebra two"]) {
      assert.equal((await app.send("POST", "/api/v1/tickets", { as: ana, body: { name } })).status, 201);
    }
    assert.equal((await app.send("POST", "/api/v1/tickets/leak", { as: ana })).status, 500);
    assert.equal((await app.send("POST", "/remind", { as: ana })).status, 200);
    await app.said("reminded");
    app.tell("SIGTERM"); // What waits is sent at the end.
    assert.equal((await app.ended).status, 0);
    return { said: app.output.stdout + app.output.stderr, whose: [app.workspace, member, ana] };
  };
  const { said, whose } = await run({});
  const [{ body, ...sent } = assert.fail("nothing arrived"), ...others] = got;
  assert.deepEqual([sent, others], [{ key }, []]);
  const all = numbersIn(body);
  const named = (name: string) => all.filter((one) => one.name === name);
  const counts = (name: string) =>
    Object.fromEntries(named(name).map(({ labels, count }) => [Object.values(labels).join(" "), count]));
  assert.deepEqual(counts("fw.action.duration"), {
    ...{ "ticket.create ok": 2, "ticket.leak failed": 1 },
    "ticket.begin ok": 1,
  });
  assert.deepEqual(counts("fw.job.duration"), { "ticket.remind done": 1 });
  assert.deepEqual(counts("fw.measure.duration"), { "other ok": 1, "planning ok": 1 });
  const requests = named("http.server.request.duration");
  const statuses = requests.map(({ labels, count }) => [labels["http.response.status_code"], count]);
  assert.deepEqual(statuses.toSorted(), [
    [200, 1],
    [200, 1],
    [201, 2],
    [500, 1],
  ]);
  const [waited] = requests.filter(({ labels }) => labels["http.route"] === "/waits/:token");
  assert.ok(waited?.sum !== undefined && waited.sum >= 0.6 && waited.sum < 5, `${waited?.sum} seconds`);
  for (const hidden of [typed, "zebra", ...whose]) {
    assert.equal(body.includes(hidden), false, hidden);
  }
  assert.equal(said.includes(key), false);
  assert.match(said, /"event":"numbers\.not_sent"/u);
  await run({ APP__CORE__TELEMETRY: "false" });
  assert.equal(got.length, 1);
});

const traced = {
  "schema/seat.json": {
    ...{ format: 1, id: "col_seat", name: "seat", plural: "seats", scope: "workspace" },
    fields: [{ id: "fld_seat_name", name: "name", type: "string", unique: true, personal: false }],
  },
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    export const agent = defineRole("agent", { grants: ["seat.create", "seat.read", "seat.take"].map((right) => allow(right)) });`,
  "routes/seats.ts": `import { job, route, string } from "@unpublished/sdk";
    export const print = job("seat.print", { tries: 1, async run({ data, measure }) {
      await data.seat!.count();
      await measure("ask printer", () => fetch("http://127.0.0.1:1/zebrafish"));
    } });
    export const take = route("POST /seats/:word", {
      writes: ["seat"], action: "seat.take", body: { name: string({ required: true }) },
      async handle({ body, data, later }) {
        await data.seat!.create({ name: body.name });
        later(print, {});
      } });
    export const look = route("GET /seats/:word", { query: { q: string() }, async handle({ data, params, query, measure }) {
      await data.seat!.find({ where: { name: query.q } });
      return measure(params.word as "seat", () => ["x"]);
    } });`,
};

test("(S) S-057.3 a request and its job are two traces with a link, a stranger chooses neither number, and nothing typed is in them", async (t) => {
  const { address, got } = await collectorFor(t);
  const variables = {
    ...{ OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: address, OTEL_TRACES_SAMPLER_ARG: "1" },
    APP__CORE__PROXIES: '["127.0.0.1"]',
  };
  const app = await started(t, known, { ...inProduction, ...variables }, traced);
  await joined(app.database, app.workspace, ana, "agent");
  const [foreign, part] = ["a".repeat(32), "b".repeat(16)];
  const headers = {
    ...{ traceparent: `00-${foreign}-${part}-01`, tracestate: `x=${typed}`, baggage: `x=${typed}` },
    ...{ "user-agent": typed, "x-forwarded-for": "203.0.113.7" },
  };
  const take = (more: object) => app.send("POST", `/seats/${typed}`, { as: ana, body: { name: typed }, ...more });
  const statuses = [
    (await app.send("GET", `/seats/${typed}?q=${typed}`, { as: ana, headers })).status,
    (await take({})).status,
    (await take({ headers: { traceparent: `00-${foreign}-${typed}` } })).status, // The database says that this name is taken.
    (await app.send("GET", `/${typed}`, { as: ana })).status,
  ];
  assert.deepEqual(statuses, [200, 204, 409, 404]);
  await app.said('"event":"job.failed"');
  app.tell("SIGTERM"); // What waits is sent at the end.
  assert.equal((await app.ended).status, 0);
  const parts = got.flatMap(({ body }) => partsIn(body));
  const whole = parts.filter(({ parent }) => parent === "");
  const called = (name: string) => whole.filter((one) => one.name === name);
  const [looked = assert.fail()] = called("GET /seats/:word");
  const [taken = assert.fail(), refused] = called("POST /seats/:word");
  const [job = assert.fail()] = called("seat.print");
  const [lost] = called("GET");
  assert.equal(whole.length, 5);
  assert.deepEqual([looked.links, refused?.links, lost?.links], [[`${foreign} ${part}`], [], []]);
  assert.equal(
    parts.some(({ trace }) => trace === foreign),
    false,
  );
  assert.deepEqual(job.links, [`${taken.trace} ${taken.id}`]);
  assert.deepEqual([job.values["fw.request"], job.values["error.type"]], [taken.trace, "job.failed"]);
  const below = (one: SentPart): string[] =>
    parts
      .filter(({ trace, parent }) => trace === one.trace && parent === one.id)
      .flatMap((inner) => [inner.name, ...below(inner)]);
  const named = (one: SentPart) => below(one).filter((name) => !name.endsWith("framework"));
  // The name was taken. That is no fault of the app, so no part of it is one, or a tool shows it among the broken ones.
  const faults = parts.filter(({ trace, values }) => trace === refused?.trace && "error.type" in values);
  assert.deepEqual([below(refused ?? assert.fail()).includes("write seat"), faults], [true, []]);
  assert.deepEqual(named(looked), ["wait for connection", "transaction", "read seat", "other"]);
  assert.deepEqual(named(taken).slice(-4), ["seat.take", "wait for connection", "transaction", "write seat"]);
  assert.deepEqual(named(job), ["wait for connection", "transaction", "count seat", "ask printer"]);
  for (const hidden of ["zebrafish", ana, "203.0.113.7", "127.0.0.1"]) {
    assert.equal(
      got.some(({ body }) => body.includes(hidden)),
      false,
      hidden,
    );
  }
});
