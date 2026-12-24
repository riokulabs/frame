// Once it is closed, code reaches nothing but the address of the setup (RFC 33 rules 17, 18 and 20).
import assert from "node:assert/strict";
import dgram from "node:dgram";
import dns, * as dnsByName from "node:dns";
import { once } from "node:events";
import http from "node:http";
import http2 from "node:http2";
import net, { type AddressInfo } from "node:net";
import { after, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import tls from "node:tls";
import { inspect, promisify } from "node:util";
import { closeNetwork, hearOutsideCalls, type OutsideCall } from "../../src/guard/network.ts";

/** Counts who reaches it. */
async function counting() {
  const server = net.createServer((socket) => {
    reached.count += 1;
    socket.on("error", () => {}).end("hello");
  });
  const reached = { count: 0, port: 0 };
  await once(server.listen(0, "127.0.0.1"), "listening");
  after(() => server.close());
  reached.port = (server.address() as AddressInfo).port;
  return reached;
}
const [open, second, other] = [await counting(), await counting(), await counting()];
const datagrams = dgram.createSocket("udp4");
let received = 0;
datagrams.on("message", () => {
  received += 1;
});
await once(datagrams.bind(0, "127.0.0.1"), "listening");
after(() => datagrams.close());

// All of this was there before the network was closed.
const kept = { connect: net.connect, socket: new net.Socket(), resolver: new dns.Resolver() };
closeNetwork({ engine: "postgres", host: "127.0.0.1", port: open.port });
const calls: OutsideCall[] = [];
hearOutsideCalls((call) => calls.push(call));

const host = "127.0.0.1";
const { port } = other;
const name = "secret.example.com";
const failure = async (from: NodeJS.EventEmitter) => {
  // Without a limit, a way that is open would let the test wait for ever.
  const [error] = await once(from, "error", { signal: AbortSignal.timeout(2000) });
  return error;
};
const answered = (ask: (done: (error: unknown) => void) => unknown) =>
  Promise.race([new Promise((resolve) => ask(resolve)), setTimeout(2000, "no answer", { ref: false })]);
const thrown = (run: () => Promise<unknown>) =>
  run().then(
    () => undefined,
    (error: unknown) => error,
  );
const says = async (at: { port: number }) => {
  const [data] = await once(net.connect(at.port, host), "data", { signal: AbortSignal.timeout(2000) });
  return String(data);
};

const connections: Readonly<Record<string, () => Promise<unknown>>> = {
  "net.connect": () => failure(net.connect(port, host)),
  "net.createConnection": () => failure(net.createConnection({ port, host })),
  "net.connect, kept from before": () => failure(kept.connect(port, host)),
  "a socket from before": () => failure(kept.socket.connect(port, host)),
  "a name of this computer": () => failure(net.connect(port, "localhost")),
  "the open port, by another name": () => failure(net.connect(open.port, "localhost")),
  "the open port on another computer": () => failure(net.connect(open.port, name)),
  "no computer": () => failure(net.connect(port)),
  "a socket file": () => failure(net.connect("/run/docker.sock")),
  "a socket file beside the open address": () =>
    failure(net.connect({ path: "/run/docker.sock", port: open.port, host })),
  tls: () => failure(tls.connect(port, host)),
  http: () => failure(http.get({ port, host })),
  "http with an agent": () =>
    failure(
      http.get({
        ...{ port, host },
        agent: Object.assign(new http.Agent(), { createConnection: (to: net.NetConnectOpts) => net.connect(to) }),
      }),
    ),
  http2: () => failure(http2.connect(`http://${host}:${port}`)),
  fetch: async () => ((await thrown(() => fetch(`http://${host}:${port}`))) as Error).cause,
};
const names: Readonly<Record<string, () => Promise<unknown>>> = {
  "dns.lookup": () => answered((done) => dns.lookup(name, done)),
  "dns.lookup with options": () => answered((done) => dns.lookup(name, { all: true }, done)),
  "lookup as a promise": () => thrown(() => promisify(dns.lookup)(name)),
  "dns.promises.lookup": () => thrown(() => dns.promises.lookup(name)),
  "dns.lookupService": () => answered((done) => dns.lookupService(host, 80, done)),
  "dns.resolve4": () => answered((done) => dns.resolve4(name, done)),
  "dns.resolve": () => answered((done) => dns.resolve(name, "TXT", done)),
  "dns.reverse": () => answered((done) => dns.reverse("192.0.2.1", done)),
  "a Resolver from before": () => answered((done) => kept.resolver.resolveTxt(name, done)),
  "a Resolver of dns/promises": () => thrown(() => new dns.promises.Resolver().resolveMx(name)),
};
const sending: Readonly<Record<string, () => Promise<unknown>>> = {
  "a datagram": () => {
    const socket = sender();
    socket.send("x", datagrams.address().port, host);
    return failure(socket);
  },
  "a datagram with a function": () => answered((done) => sender().send("x", datagrams.address().port, host, done)),
  "a connected datagram": () => {
    const socket = sender();
    socket.connect(datagrams.address().port, host);
    return failure(socket);
  },
};
function sender() {
  const socket = dgram.createSocket("udp4");
  after(() => socket.close());
  return socket;
}

for (const [what, ways] of Object.entries({ connection: connections, name: names, datagram: sending })) {
  for (const [way, attempt] of Object.entries(ways)) {
    test(`(S) RFC 33 rules 17 and 18: refused, heard and without an address: ${way}`, async () => {
      calls.length = 0;
      const error = await attempt();
      assert.ok(error instanceof Error, inspect(error));
      assert.equal("code" in error && error.code, "test.outside_call");
      for (const text of [inspect(error, { depth: 10 }), JSON.stringify(calls)]) {
        for (const secret of [`${port}`, `${open.port}`, host, name, "docker"]) {
          assert.equal(text.includes(secret), false, `${secret} in ${text}`);
        }
      }
      assert.equal(calls[0]?.what, what);
      assert.match(calls[0]?.place ?? "", /network\.test\.ts:\d+/);
    });
  }
}

test("(S) RFC 33 rule 17: WebSocket and a proxy from the environment reach nothing either", async () => {
  calls.length = 0;
  await once(new WebSocket(`ws://${host}:${port}`), "error", { signal: AbortSignal.timeout(2000) });
  const agent = new http.Agent({ proxyEnv: { HTTP_PROXY: `http://${host}:${port}` } });
  const error = await failure(http.get({ host, port: open.port, agent }));
  assert.equal(error.code, "test.outside_call");
  assert.deepEqual(
    calls.map((call) => call.what),
    ["connection", "connection"],
  );
});

test("a new list of name servers opens nothing", async () => {
  dns.setServers([host]);
  const error = await answered((done) => dns.resolve4(name, done));
  assert.equal((error as { code?: string }).code, "test.outside_call");
});

test("RFC 33 rule 17: the open address is reached, also after a refused try and with a new connection", async () => {
  calls.length = 0;
  assert.equal(await says(open), "hello");
  await failure(net.connect(port, host));
  assert.equal(await says(open), "hello");
  assert.equal(calls.length, 1);
});

test("not closed yet: each function of node:dns that is imported by its name", () => {
  const isClosed = (way: string) => Reflect.get(dnsByName, way) === Reflect.get(dns, way);
  const ways = Object.keys(dns).filter((way) => /^(?:lookup|resolve|reverse)/.test(way));
  // Whoever closes them changes this to none, and takes the gap out of the README and of `closeNetwork`.
  assert.deepEqual(ways.filter((way) => !isClosed(way)).sort(), [
    ...["lookup", "lookupService", "resolve", "resolve4", "resolve6", "resolveAny", "resolveCaa", "resolveCname"],
    ...[
      "resolveMx",
      "resolveNaptr",
      "resolveNs",
      "resolvePtr",
      "resolveSoa",
      "resolveSrv",
      "resolveTlsa",
      "resolveTxt",
    ],
    "reverse",
  ]);
});

test("(S) with a lookup imported by its name, the connection after it is refused and heard", async () => {
  calls.length = 0;
  const { lookup } = dnsByName;
  const found = await new Promise<string>((resolve) => lookup("localhost", 4, (_, address) => resolve(address)));
  assert.equal((await failure(net.connect({ port, host: found, lookup }))).code, "test.outside_call");
  assert.equal((await failure(net.connect({ port, host: "localhost", lookup }))).code, "test.outside_call");
  assert.deepEqual(
    calls.map((call) => call.what),
    ["connection", "connection"],
  );
});

test("a second address can be opened, and the first stays open. An address in digits is no name", async () => {
  assert.equal((await failure(net.connect(second.port, host))).code, "test.outside_call");
  closeNetwork({ engine: "mariadb", host, port: second.port });
  assert.deepEqual([await says(open), await says(second)], ["hello", "hello"]);
  assert.deepEqual(await dns.promises.lookup("::1"), { address: "::1", family: 6 });
});

test("RFC 33 rule 17: the name in a setup is looked up, and that one alone", async () => {
  closeNetwork({ engine: "postgres", host: "localhost", port: 1 });
  assert.equal(await answered((done) => dns.lookup("localhost", done)), null);
  assert.ok((await promisify(dns.lookup)("localhost")).address);
  assert.equal((await failure(net.connect(1, "localhost"))).code === "test.outside_call", false);
  assert.equal((await failure(net.connect(port, "localhost"))).code, "test.outside_call");
});

test("a setup without a port opens the usual one of its engine", async () => {
  const [databaseHost, stop] = ["db.example.com", new Error("It got as far as looking up the name.")];
  const lookup: net.LookupFunction = (_, __, done) => done(stop, "", 4);
  const at = (port: number) => failure(net.connect({ host: databaseHost, port, lookup }));
  closeNetwork({ engine: "mariadb", host: databaseHost });
  assert.deepEqual([await at(3306), (await at(5432)).code], [stop, "test.outside_call"]);
  closeNetwork({ engine: "postgres", host: databaseHost });
  assert.equal(await at(5432), stop);
});

test("(S) nobody was reached by any of this", () => {
  assert.deepEqual([other.count, received], [0, 0]);
});
