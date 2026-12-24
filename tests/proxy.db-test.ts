// The proxy that other tests put in front of an app. It uses no database, but only `test:db` may start a container.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { request } from "node:https";
import { type AddressInfo, connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, type TestContext, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { call } from "../scripts/check/containers/containers.ts";
import { type ProxyOptions, startProxy } from "../scripts/check/proxy/proxy.ts";

const folder = mkdtempSync(join(tmpdir(), "proxy-"));
after(() => rmSync(folder, { recursive: true }));

function settingsWith(name: string, text: string): string {
  const file = join(folder, name);
  writeFileSync(file, text);
  return file;
}

/** An app that says its name and which host was asked for. */
async function appCalled(t: TestContext, name: string): Promise<number> {
  const server = createServer((asked, answer) => answer.end(`${name} for ${asked.headers.host}`));
  t.after(() => server.close());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
}

const siteFor = (appPort: number) => `desk.example.com {\n  reverse_proxy 127.0.0.1:${appPort}\n}\n`;

async function inFront(t: TestContext, name: string, options: ProxyOptions = {}) {
  const proxy = await startProxy(settingsWith(name, siteFor(await appCalled(t, name))), options);
  t.after(proxy.stop);
  return proxy;
}

/** The certificate is checked, and has to be for this name. */
async function get(port: number, ca: string): Promise<string> {
  const asked = request({
    ...{ host: "127.0.0.1", port, ca, servername: "desk.example.com", agent: false },
    headers: { host: "desk.example.com" },
  });
  asked.end();
  const [answer]: IncomingMessage[] = await once(asked, "response");
  return (await answer?.setEncoding("utf8").toArray())?.join("") ?? "";
}

/** What the program says inside the container. */
async function inside(name: string, ...command: string[]): Promise<string> {
  const { code, output } = await call("podman", ["exec", name, ...command]);
  assert.equal(code, 0, output);
  return output;
}

const isThere = async (name: string) => (await call("podman", ["container", "exists", name])).code === 0;

test("a request with https reaches the app, and only the root of this proxy proves it", async (t) => {
  // Two at once: each has its own port, app and root.
  const [one, other] = await Promise.all([inFront(t, "one"), inFront(t, "other")]);
  assert.equal(await get(one.port, one.root), "one for desk.example.com");
  assert.equal(await get(other.port, other.root), "other for desk.example.com");
  await assert.rejects(get(one.port, other.root), {
    code: /^(UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|CERT_SIGNATURE_FAILURE)$/,
  });
});

test("(S) nothing but its own port is open, at 127.0.0.1 alone, and port 2019 answers nobody", async (t) => {
  const { name, port } = await inFront(t, "ports");
  const links = await inside(name, "ls", "-l", "/proc/1/fd");
  const own = new Set([...links.matchAll(/socket:\[(\d+)\]/g)].map(([, inode]) => inode));
  const open: string[] = [];
  for (const kind of ["tcp", "tcp6", "udp", "udp6"]) {
    for (const line of (await inside(name, "cat", `/proc/net/${kind}`)).split("\n").slice(1)) {
      const [, local = "", , state, , , , , , inode] = line.trim().split(/\s+/);
      // 0A is a server that listens. For udp there is no such state, so each one counts.
      if (own.has(inode) && (state === "0A" || kind.startsWith("udp"))) {
        const [address, hex = ""] = local.split(":");
        open.push(`${kind} ${address} ${Number.parseInt(hex, 16)}`);
      }
    }
  }
  // 127.0.0.1, as Linux writes it. The one of udp is for HTTP/3.
  assert.deepEqual([...new Set(open)].sort(), [`tcp 0100007F ${port}`, `udp 0100007F ${port}`]);
  await assert.rejects(once(connect(2019, "127.0.0.1"), "connect"), { code: "ECONNREFUSED" });
});

test("(S) it has limits and no rights, gets only its settings, and its key stays inside", async (t) => {
  const { name, root } = await inFront(t, "rights");
  const status = await inside(name, "grep", "-E", "^(Uid|CapEff|CapPrm|CapBnd|NoNewPrivs):", "/proc/1/status");
  assert.deepEqual(
    status
      .trim()
      .split("\n")
      .map((line) => line.split(/\s+/).join(" ")),
    [
      "Uid: 65534 65534 65534 65534",
      ...["CapPrm: 0000000000000000", "CapEff: 0000000000000000", "CapBnd: 0000000000000000"],
      "NoNewPrivs: 1",
    ],
  );
  const limits = await inside(name, "cat", "/sys/fs/cgroup/cpu.max", "/sys/fs/cgroup/memory.max");
  assert.equal(limits, "100000 100000\n268435456\n");
  const { output } = await call("podman", [
    ...["container", "inspect", "--format", "{{range .Mounts}}{{.Type}} {{.Source}} {{.Destination}} {{.RW}};{{end}}"],
    name,
  ]);
  assert.equal(output, `bind ${join(folder, "rights")} /settings/Caddyfile false;\n`);
  // The key is where the root is, so whoever gives out the wrong file is noticed.
  assert.match(await inside(name, "cat", "/data/caddy/pki/authorities/local/root.key"), /PRIVATE KEY/);
  assert.match(root, /^-----BEGIN CERTIFICATE-----\n[\w+/=\n]+-----END CERTIFICATE-----\n$/);
});

test("settings with a mistake and a port that is taken say why, and leave no container", async (t) => {
  const wrong = settingsWith("wrong", "desk.example.com {\n  reverse_proxi 127.0.0.1:1\n}\n");
  const right = settingsWith("right", siteFor(1));
  const taken = await appCalled(t, "taken");
  for (const [start, reason] of [
    [() => startProxy(wrong), /\/settings\/Caddyfile:2[\s\S]*reverse_proxi/],
    [() => startProxy(right, { port: taken }), /address already in use/],
  ] as const) {
    const { message } = await start().then(
      () => assert.fail("It came up."),
      (error: Error) => error,
    );
    assert.match(message, reason);
    const [name] = /^proxy-test-\S+(?= with the settings .+ ended before it was ready)/.exec(message) ?? [];
    assert.equal(await isThere(name ?? assert.fail(message)), false);
  }
});

test("(S) settings with an address or a port of their own open nothing, and say so", async (t) => {
  const app = await appCalled(t, "open");
  const address = siteFor(app).replace("{\n", "{\n  bind 0.0.0.0\n");
  const port = siteFor(app).replace("desk.example.com", `desk.example.com:${await appCalled(t, "other")}`);
  for (const [name, text] of Object.entries({ address, port })) {
    const start = startProxy(settingsWith(name, text)).then(({ stop }) => stop());
    await assert.rejects(start, /It may open only "listen":\["127\.0\.0\.1:\d+"\], and these settings say "listen":\[/);
  }
});

/** A test file of its own that starts a proxy. Gives the name of its container and how the file ended. */
async function runFile(name: string, end: string, options: ProxyOptions = {}) {
  const file = join(folder, `${name}.mjs`);
  const helper = new URL("../scripts/check/proxy/proxy.ts", import.meta.url).href;
  const settings = settingsWith(name, siteFor(1));
  writeFileSync(
    file,
    `import { test } from "node:test";
import { startProxy } from ${JSON.stringify(helper)};
test("uses a proxy", async (t) => {
  const proxy = await startProxy(${JSON.stringify(settings)}, ${JSON.stringify(options)});
  t.after(proxy.stop);
  console.log("name " + proxy.name + " ");
  ${end}
});
`,
  );
  const { code, output } = await call(process.execPath, [file], {
    env: { ...process.env, NODE_TEST_CONTEXT: undefined },
  });
  const [, container] = /name (proxy-test-\S+) /.exec(output) ?? assert.fail(output);
  return { code, container: container ?? "" };
}

test("it is gone at once after a test that passes and one that fails", async () => {
  const passed = await runFile("passes", "");
  const failed = await runFile("fails", 'throw new Error("as planned");');
  assert.deepEqual([passed.code, failed.code], [0, 1]);
  assert.deepEqual([await isThere(passed.container), await isThere(failed.container)], [false, false]);
});

// It waits for the end of a container, which takes these seconds.
test("after a test that ends in the middle and stops nothing, it is gone within its time", async () => {
  // As after a kill, nothing that the test prepared for its end runs any more.
  const { container } = await runFile("ends", "process.exit(3);", { secondsToLive: 6 });
  assert.equal(await isThere(container), true);
  const end = performance.now() + 10_000;
  while ((await isThere(container)) && performance.now() < end) {
    await sleep(200);
  }
  assert.equal(await isThere(container), false);
});
