import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import type { Socket } from "node:net";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import tls from "node:tls";
import { promisify } from "node:util";
import type { Secret } from "@unpublished/contracts";
import { failed, guard, refused } from "./support/guard.ts";
import { authorityFile, onlyName, otherName, right, saying, sayingAll, serve, unknown } from "./support/server.ts";

tls.setDefaultCACertificates([...tls.getCACertificates("default"), readFileSync(authorityFile, "utf8")]);
const secret = (text: string): Secret => ({ reveal: () => text });
const fine = sayingAll("fine");
/** On the public internet, but in a network that was given back, so no test sends anything to a stranger. */
const ofNobody = "3ffe::1";

test("RFC 48 rules 13 to 15 and 24: what the other side hears", async (t) => {
  const server = await serve(t, fine, right);
  const { call } = guard();
  const at = `https://shop.example.com:${server.port}/api/`;
  await call(
    at,
    {
      method: "POST",
      path: "/orders/{id}",
      values: { id: "a/b" },
      query: { q: "x y" },
      headers: { "X-A": "1" },
      json: [1],
    },
    {
      secret: { header: "Authorization", before: "Bearer " },
      value: { address: at, secret: secret("word"), from: "operator" },
    },
  );
  assert.equal(
    server.heard,
    [
      "POST /api/orders/a%2Fb?q=x%20y HTTP/1.1",
      `host: shop.example.com:${server.port}`,
      "connection: close",
      "accept-encoding: gzip",
      "content-length: 3",
      "content-type: application/json",
      "x-a: 1",
      "authorization: Bearer word",
      "",
      "[1]",
    ].join("\r\n"),
  );
  await server.allClosed();
  assert.equal(server.count, 1);
});

test("RFC 48 rule 13: a request without a body says so if its method usually has one", async (t) => {
  const server = await serve(t, fine);
  const lengths: boolean[] = [];
  for (const method of ["GET", "DELETE", "POST", "PUT", "PATCH"] as const) {
    server.heard = "";
    await guard().call(`http://shop.example.com:${server.port}`, { method });
    assert.doesNotMatch(server.heard, /transfer-encoding/iu);
    lengths.push(/^content-length: 0\r$/mu.test(server.heard));
  }
  assert.deepEqual(lengths, [false, false, true, true, true]);
});

test("RFC 48 rule 13: (S) each body comes with its length, so nobody reads it as a request of its own", async (t) => {
  const server = await serve(t, fine);
  const body = "GET /admin HTTP/1.1\r\nhost: shop.example.com\r\n\r\n";
  for (const method of ["GET", "HEAD", "DELETE", "POST"] as const) {
    server.heard = "";
    await guard().call(`http://shop.example.com:${server.port}`, { method, body });
    const [head = "", ...rest] = server.heard.split("\r\n\r\n");
    assert.match(head, new RegExp(`^content-length: ${body.length}$`, "mu"), method);
    assert.doesNotMatch(head, /transfer-encoding/iu);
    assert.equal(rest.join("\r\n\r\n"), body);
  }
});

test("RFC 48 rule 18: a public address of IPv6 in the address of the server is not inside", async () => {
  const { call, questions, asked } = guard({ isAllowed: () => false });
  await assert.rejects(call(`https://[${ofNobody}]`, {}, { seconds: 0.2 }), { code: "call.failed" });
  assert.deepEqual([questions, asked], [[], []]);
});

test("RFC 48 rule 18: (S) a name that leads outside first and inside later is asked for once", async (t) => {
  const server = await serve(t, fine);
  // Nothing listens at the first, so the call fails, and it may not come to the second answer.
  const inner = guard({ addresses: [[ofNobody], ["127.0.0.1"]], isAllowed: (name) => name === "allowUnencrypted" });
  await assert.rejects(inner.call(`http://shop.example.com:${server.port}`, {}, { seconds: 0.2 }));
  assert.deepEqual([inner.asked, server.count], [["shop.example.com"], 0]);
});

test("RFC 48 rules 18 and 20: (S) an address inside is refused, and one of two is enough", async (t) => {
  const server = await serve(t, fine);
  const hosts = ["0x7f.1", "2130706433", "127.0.0.1", "[::ffff:127.0.0.1]", "shop.example.com"];
  for (const host of hosts) {
    for (const addresses of [["127.0.0.1"], ["8.8.8.8", "127.0.0.1"], ["::ffff:127.0.0.1"], ["10.0.0.1", "8.8.8.8"]]) {
      const { call } = guard({ addresses: [addresses], isAllowed: (name) => name === "allowUnencrypted" });
      await assert.rejects(call(`http://${host}:${server.port}`), refused("address.not_allowed"), host);
    }
  }
  assert.equal(server.count, 0);
});

test("RFC 48 rule 20: what the operator is asked, at each call", async (t) => {
  const server = await serve(t, fine);
  const { call, questions, asked } = guard();
  for (const host of ["shop.example.com", "0x7f.1"]) {
    questions.length = 0;
    await call(`http://${host}:${server.port}`);
    const entry = `${host === "0x7f.1" ? "127.0.0.1" : host}:${server.port}`;
    assert.deepEqual(questions, [`allowUnencrypted ${entry}`, `allowInside ${entry}`]);
  }
  assert.deepEqual(asked, ["shop.example.com"]); // Rule 18: nobody is asked for a number.
  const usual = guard({ isAllowed: () => false });
  await assert.rejects(usual.call("http://[::1]"), refused("address.not_allowed"));
  await assert.rejects(usual.call("https://shop.example.com"), refused("address.not_allowed"));
  assert.deepEqual(usual.questions, ["allowUnencrypted [::1]:80", "allowInside shop.example.com:443"]);
});

test("RFC 48 rule 21: (S) an address from a workspace never leads inside or goes out unencrypted", async (t) => {
  const server = await serve(t, fine, right);
  for (const scheme of ["http", "https"]) {
    const { call, questions } = guard();
    const value = { address: `${scheme}://shop.example.com:${server.port}`, from: "workspace" } as const;
    await assert.rejects(call("", {}, { value }), refused("address.not_allowed"));
    assert.deepEqual(questions, []);
  }
  assert.equal(server.count, 0);
});

const run = promisify(execFile);
async function inProcess(address: string, env: Record<string, string>): Promise<string> {
  const { stdout } = await run(process.execPath, [join(import.meta.dirname, "support/calling.ts"), address], { env });
  return stdout.trim();
}

for (const [how, env] of [
  ["", {}],
  [", also with NODE_TLS_REJECT_UNAUTHORIZED=0", { NODE_TLS_REJECT_UNAUTHORIZED: "0" }],
] as const) {
  test(`RFC 48 rules 22 and 23: (S) nothing is sent to who does not prove its name${how}`, async (t) => {
    const trust = { ...env, NODE_EXTRA_CA_CERTS: authorityFile };
    const wrong: [tls.TlsOptions, string][] = [
      [otherName, "shop.example.com"],
      [otherName, "127.0.0.1"],
      [onlyName, "127.0.0.1"],
      [unknown, "shop.example.com"],
      [unknown, "127.0.0.1"],
    ];
    await Promise.all(
      wrong.map(async ([certificate, host]) => {
        const server = await serve(t, fine, certificate);
        const end = await inProcess(`https://${host}:${server.port}`, trust);
        assert.deepEqual([end, server.heard, server.count], ["call.failed: not_proven", "", 1]);
      }),
    );
    // The same way, with the right certificate: so those above failed because of theirs.
    const server = await serve(t, fine, right);
    assert.equal(await inProcess(`https://shop.example.com:${server.port}`, trust), "200");
    assert.equal(await inProcess(`https://127.0.0.1:${server.port}`, trust), "200");
  });
}

test("RFC 48 rule 22: (S) a server without TLS, or with an old one, hears nothing of the request", async (t) => {
  const plain = await serve(t, (socket) => socket.end("HTTP/1.1 200 OK\r\n\r\n"));
  await assert.rejects(guard().call(`https://shop.example.com:${plain.port}/marked`), failed("not_proven"));
  assert.doesNotMatch(plain.heard, /marked/u);
  const old = { ...right, minVersion: "TLSv1", maxVersion: "TLSv1.1", ciphers: "DEFAULT@SECLEVEL=0" } as const;
  const server = await serve(t, fine, old);
  // Also if the variables of the environment would take an old one.
  const env = {
    NODE_EXTRA_CA_CERTS: authorityFile,
    NODE_OPTIONS: "--tls-min-v1.0 --tls-cipher-list=DEFAULT@SECLEVEL=0",
  };
  assert.equal(await inProcess(`https://shop.example.com:${server.port}`, env), "call.failed: not_proven");
  assert.equal(server.heard, "");
});

test("RFC 48 rule 26: (S) variables for a proxy have no effect", async (t) => {
  const [proxy, server] = [await serve(t, fine), await serve(t, sayingAll("", "201 Created"))];
  const at = `http://127.0.0.1:${proxy.port}`;
  const env = { HTTP_PROXY: at, HTTPS_PROXY: at, http_proxy: at, https_proxy: at, NODE_USE_ENV_PROXY: "1" };
  assert.equal(await inProcess(`http://shop.example.com:${server.port}`, env), "201");
  assert.equal(proxy.count, 0);
});

test("RFC 48 rule 25: (S) a redirect is an answer, and nobody follows it", async (t) => {
  const other = await serve(t, fine);
  const location = `http://127.0.0.1:${other.port}/`;
  const server = await serve(t, sayingAll("", "302 Found", `\nlocation: ${location}`));
  const { status, headers } = await guard().call(`http://shop.example.com:${server.port}`);
  assert.deepEqual([status, headers.location, other.count], [302, location, 0]);
});

/** Each wrong part, in the order of rule 35. The first of those that are wrong counts. */
const order: [name: string, change: (call: Wrong) => void, end: object][] = [
  ["the request", (call) => Object.assign(call.request, { path: "a" }), { name: "TypeError" }],
  ["the setting", (call) => Object.assign(call, { address: undefined }), refused("settings.not_set_up")],
  ["the path", (call) => Object.assign(call.request, { path: "/.." }), refused("address.not_allowed")],
  ["the name", (call) => Object.assign(call, { addresses: [] }), failed("unreachable")],
];
interface Wrong {
  request: { path: string };
  address: string | undefined;
  addresses: string[][];
}
for (const [index, [name, change, end]] of order.entries()) {
  const next = order[index + 1];
  test(`RFC 48 rule 35: ${name} ${next ? `counts before ${next[0]}` : "counts last"}`, async () => {
    const wrong: Wrong = { request: { path: "/a" }, address: "http://shop.example.com:9", addresses: [["127.0.0.1"]] };
    next?.[1](wrong);
    change(wrong);
    const { call, reports } = guard({ addresses: wrong.addresses });
    const more = wrong.address === undefined ? { value: undefined } : {};
    await assert.rejects(call(wrong.address ?? "", wrong.request, more as object), end);
    assert.equal(reports.length, name === "the request" ? 0 : 1); // Rule 36.
  });
}

test("RFC 48 rule 34: what counts as not set up", async () => {
  const address = "https://shop.example.com";
  const header = { header: "x-key" };
  const values: [object, object | undefined][] = [
    [{ address: "shop.example.com" }, undefined],
    [{ address }, header],
    [{ address, secret: secret("") }, header],
    [{ address, secret: secret("a\r\nb: c") }, header],
    [{ address, secret: secret("word€") }, header],
  ];
  for (const [value, described] of values) {
    const { call, asked } = guard();
    const more = { value: { from: "operator", ...value }, ...(described && { secret: described }) };
    await assert.rejects(call("", {}, more as object), refused("settings.not_set_up"));
    assert.deepEqual(asked, []);
  }
});

const marked = "hunter2";
test("RFC 48 rules 31 and 36: (S) what is told of a call, and nothing marked in it", async (t: TestContext) => {
  const answers = {
    good: sayingAll(marked, "404 Not Found", `\nx-a: ${marked}`),
    broken: saying(`200 OK\ncontent-length: 99\nx-a: ${marked}`, marked),
    noHttp: (socket: Socket) => socket.end(marked),
  };
  const told: unknown[] = [];
  for (const answer of Object.values(answers)) {
    const server = await serve(t, (socket) => {
      answer(socket);
      socket.end();
    });
    const { call, reports } = guard();
    const address = `http://shop.example.com:${server.port}/${marked}`;
    const end = await call(
      address,
      { method: "POST", path: `/${marked}`, query: { [marked]: marked }, headers: { "x-b": marked }, body: marked },
      { owner: "csat", secret: { header: "x-key" }, value: { address, secret: secret(marked), from: "operator" } },
    ).catch((error: unknown) => {
      assert.ok(error instanceof Error);
      assert.doesNotMatch(`${error.stack} ${JSON.stringify(error)}`, new RegExp(marked, "u"));
      assert.equal(error.cause, undefined);
      return undefined;
    });
    told.push(
      ...reports.map(({ ms, ...entry }) => ({ ...entry, isTime: Number.isInteger(ms) && ms >= 0, end: end?.status })),
    );
  }
  const common = { server: "shop", plugin: "csat", isTime: true };
  assert.deepEqual(told, [
    { ...common, status: 404, end: 404 },
    { ...common, reason: "broken_off", end: undefined },
    { ...common, reason: "broken_off", end: undefined },
  ]);
});
