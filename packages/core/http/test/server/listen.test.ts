import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { type AddressInfo, connect, createServer, Server } from "node:net";
import { platform } from "node:os";
import { type TestContext, test } from "node:test";
import { type ListenOptions, listen } from "../../src/server/server.ts";
import { freePort, send } from "../support/connection.ts";

const inTime = { timeout: 5_000 };

/** Another program, at a port that was free. */
async function otherAt(t: TestContext, host: string): Promise<number> {
  const other = createServer().listen(0, host);
  await once(other, "listening");
  t.after(() => other.close());
  return (other.address() as AddressInfo).port;
}
async function listening(t: TestContext, options: Partial<ListenOptions> = {}) {
  const port = options.port ?? (await freePort());
  const paths: string[] = [];
  const answer: ListenOptions["answer"] = (request, response) => {
    paths.push(request.url ?? "");
    response.end("ok");
  };
  const outcome = await listen({
    host: "127.0.0.1",
    port,
    inDevelopment: false,
    answer,
    onError: assert.fail,
    ...options,
  });
  const servers = outcome.ok ? outcome.servers : [];
  t.after(() => {
    for (const server of servers) {
      server.close();
      server.closeAllConnections();
    }
  });
  const at = servers.map((server) => (server.address() as AddressInfo).address);
  return { outcome, port, at, paths, servers };
}

const get = "GET /a HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n";

/** The system says `code` for this address. */
function withoutAddress(t: TestContext, address: string, code: string): void {
  const { listen: real } = Server.prototype;
  t.mock.method(Server.prototype, "listen", function (this: Server, port: number, host: string) {
    if (host !== address) {
      return Reflect.apply(real, this, [port, host]);
    }
    process.nextTick(() => this.emit("error", Object.assign(new Error(code), { code })));
    return this;
  });
}

test("RFC 31 rule 11: in development it listens at both addresses of this computer, whatever the host", async (t) => {
  for (const host of ["127.0.0.1", "::1", "localhost"]) {
    const { at, port } = await listening(t, { host, inDevelopment: true });
    assert.deepEqual(at, ["127.0.0.1", "::1"]);
    for (const address of at) {
      assert.match(await send(port, get, address), /^HTTP\/1\.1 200 OK\r\n/);
    }
  }
});

test("RFC 36 rule 1: in production it listens at core.host alone", async (t) => {
  const { at, port } = await listening(t, { host: "127.0.0.1" });
  assert.deepEqual(at, ["127.0.0.1"]);
  assert.equal(await send(port, get, "::1"), "ECONNREFUSED");
  assert.deepEqual((await listening(t, { host: "0.0.0.0" })).at, ["0.0.0.0"]);
});

const taken: [other: string, inDevelopment: boolean, named: string][] = [
  ["127.0.0.1", true, "127.0.0.1"],
  ["::1", true, "::1"],
  ["0.0.0.0", true, "127.0.0.1"],
  ["::", true, "127.0.0.1"],
  ["127.0.0.1", false, "0.0.0.0"],
  ["0.0.0.0", false, "0.0.0.0"],
  ["::", false, "0.0.0.0"],
];
for (const [other, inDevelopment, named] of taken) {
  const mode = inDevelopment ? "development" : "production";
  test(`RFC 36 rule 2: does not start in ${mode} if another program is at ${other}`, inTime, async (t) => {
    const port = await otherAt(t, other);
    const { outcome } = await listening(t, { host: inDevelopment ? "localhost" : "0.0.0.0", port, inDevelopment });
    assert.deepEqual(outcome, {
      ok: false,
      problem: {
        code: "server.cannot_listen",
        message: `The app cannot listen at ${named}, port ${port}: EADDRINUSE.`,
        where: ["core.port"],
        fix: "stop the program that has the port, or choose another one in core.port.",
      },
    });
    if (other === "::1") {
      assert.equal(await send(port, get), "ECONNREFUSED"); // The first address was open already.
    }
  });
}

test("RFC 36 rule 2: names the setting that the code of the system is about", inTime, async (t) => {
  const port = await freePort();
  const cases = [
    ["EACCES", "core.port", "choose a port from 1024 on in core.port, or allow the app to use this one."],
    ["EADDRNOTAVAIL", "core.host", "write an address of this computer in core.host."],
    ["ENOTFOUND", "core.host", "write an address of this computer in core.host."],
  ] as const;
  for (const [code, setting, fix] of cases) {
    withoutAddress(t, "10.1.2.3", code);
    const { outcome } = await listening(t, { host: "10.1.2.3", port });
    const message = `The app cannot listen at 10.1.2.3, port ${port}: ${code}.`;
    assert.deepEqual(outcome, { ok: false, problem: { code: "server.cannot_listen", message, where: [setting], fix } });
    t.mock.restoreAll();
  }
});

test("RFC 31 rule 11: without ::1, the other address is enough, in development alone", inTime, async (t) => {
  for (const code of ["EADDRNOTAVAIL", "EAFNOSUPPORT"]) {
    withoutAddress(t, "::1", code);
    assert.deepEqual((await listening(t, { inDevelopment: true })).at, ["127.0.0.1"]);
    assert.equal((await listening(t, { host: "::1" })).outcome.ok, false);
    t.mock.restoreAll();
  }
  withoutAddress(t, "127.0.0.1", "EADDRNOTAVAIL");
  assert.equal((await listening(t, { inDevelopment: true })).outcome.ok, false);
});

test("RFC 31 rule 11: any other fault at ::1 stops the start, and nothing stays open", inTime, async (t) => {
  for (const code of ["EADDRINUSE", "EACCES", "EINVAL", "EMFILE", "EPERM"]) {
    withoutAddress(t, "::1", code);
    const { outcome, port } = await listening(t, { inDevelopment: true });
    assert.equal(outcome.ok, false, code);
    assert.equal(await send(port, get), "ECONNREFUSED", code);
    t.mock.restoreAll();
  }
});

test(
  "RFC 36 rule 8: what Node.js cannot read gets the same refusal without a body, whether a developer hears of it or not",
  inTime,
  async (t) => {
    const lines = "POST /a HTTP/1.1\r\nHost: a\r\nConnection: close\r\n";
    const refused = {
      [`${lines}Content-Length: 5\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n`]: "400 Bad Request",
      [`${lines}Content-Length: 1\r\nContent-Length: 2\r\n\r\nab`]: "400 Bad Request",
      "nonsense\r\n\r\n": "400 Bad Request",
      [`${lines}X: ${"a".repeat(16_384)}\r\n\r\n`]: "431 Request Header Fields Too Large",
      // Without a refusal, a second Host behind so many lines could be left out without a word.
      [`${lines}${"a:\r\n".repeat(2_500)}Host: b\r\n\r\n`]: "431 Request Header Fields Too Large",
    };
    const heard: number[] = [];
    for (const onUnreadable of [undefined, (status: number) => void heard.push(status)]) {
      const { port, paths } = await listening(t, { onUnreadable });
      for (const [text, answer] of Object.entries(refused)) {
        assert.equal(await send(port, text), `HTTP/1.1 ${answer}\r\nConnection: close\r\n\r\n`, text.slice(0, 120));
      }
      assert.deepEqual(paths, []);
      assert.match(await send(port, `${lines}X: ${"a".repeat(16_000)}\r\n\r\n`), /^HTTP\/1\.1 200 OK\r\n/);
    }
    assert.deepEqual(heard, [400, 400, 400, 431, 431]);
  },
);

test(
  "(S) RFC 54 rule 36: a refusal never lands in the middle of an answer that somebody is getting",
  inTime,
  async (t) => {
    const heard: number[] = [];
    const { port } = await listening(t, {
      answer: (_, response) => void response.write("part"),
      onUnreadable: (status) => void heard.push(status),
    });
    const socket = connect(port, "127.0.0.1", () => socket.write("GET /a HTTP/1.1\r\nHost: a\r\n\r\n"));
    let got = "";
    socket.setEncoding("utf8").on("data", (text) => {
      if (got === "") {
        socket.write("nonsense\r\n\r\n");
      }
      got += text;
    });
    await once(socket, "close");
    assert.ok(got.endsWith("\r\n\r\n4\r\npart\r\n"), got);
    assert.deepEqual(heard, []);
  },
);

test("RFC 36 rule 9: lines that come too late are refused, also if one more always comes", inTime, async (t) => {
  const { port, paths } = await listening(t, { limits: { headersTimeout: 100, connectionsCheckingInterval: 20 } });
  const late = "HTTP/1.1 408 Request Timeout\r\nConnection: close\r\n\r\n";
  assert.equal(await send(port, "GET /a HTTP/1.1\r\nHost: a\r\n"), late);
  const socket = connect(port, "127.0.0.1", () => socket.write("GET /a HTTP/1.1\r\n"));
  const dripping = setInterval(() => socket.write("X: a\r\n"), 10);
  socket.on("error", () => {});
  const [answer] = await once(socket, "data");
  clearInterval(dripping);
  socket.destroy();
  assert.equal(String(answer), late);
  assert.deepEqual(paths, []);
});

test("1,000 new connections wait while the app has no time to take them", {
  ...inTime,
  skip: platform() !== "linux",
}, async (t) => {
  const { port } = await listening(t);
  // This process stands still until the other one has ended, so nobody takes a connection.
  const connected = execFileSync(process.execPath, [
    "--eval",
    `let connected = 0;
    const end = () => { console.log(connected); process.exit(); };
    for (let n = 0; n < 1000; n += 1) {
      require("node:net").connect(${port}, "127.0.0.1", () => { connected += 1; if (connected === 1000) end(); });
    }
    setTimeout(end, 3000);`,
  ]);
  assert.equal(Number(connected), 1_000);
});

test("RFC 36 rules 4, 8 and 9: the limits", async (t) => {
  const { servers } = await listening(t, { inDevelopment: true });
  assert.equal(servers.length, 2);
  for (const server of servers) {
    const { headersTimeout, keepAliveTimeout } = server;
    assert.deepEqual({ headersTimeout, keepAliveTimeout }, { headersTimeout: 10_000, keepAliveTimeout: 75_000 });
    assert.equal(Reflect.get(server, "connectionsCheckingInterval"), 1_000);
  }
});
