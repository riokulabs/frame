// A real proxy with https in front of an app, for the tests that `test:db` runs. It stands in a container of its own.
import { randomInt, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { call, indent } from "../containers/containers.ts";

/** Caddy 2.11.9 on Alpine. */
export const image = "docker.io/library/caddy@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0";

export interface Proxy {
  /** Of its container. */
  name: string;
  /** It listens here and at 127.0.0.1 alone. The name of the host is the one in the settings. */
  port: number;
  /** The certificate that signed the one of the proxy, as PEM. */
  root: string;
  /** Removes the container. Give it to `after` of the test, so that it is also called when the test fails. */
  stop: () => Promise<void>;
}

export interface ProxyOptions {
  /** Without it, any free port. */
  port?: number;
  /** The container ends after this time, also when the test was killed and can stop nothing. */
  secondsToLive?: number;
}

const secondsToStart = 20;
const settingsPlace = "/settings/Caddyfile";

/**
 * What must hold for every file of settings, so the file itself stays one that people can copy. Without `admin off`,
 * the administration would be open on port 2019 of this computer. With the cleaning of its storage, Caddy sometimes removes the
 * folder of its first certificate in the moment before it writes into it, and tries again only after a minute.
 */
const ownSettings = (port: number) => `{
  admin off
  persist_config off
  auto_https disable_redirects
  default_bind 127.0.0.1
  https_port ${port}
  local_certs
  skip_install_trust
  storage_clean_interval off
}
import ${settingsPlace}
`;

// The program of the image carries a right of the administrator, and without that right Linux does not start it. A copy
// carries none. A site can still name an address or a port of its own, so Caddy says first where it would listen.
const command = `set -e
cp /usr/bin/caddy /data/caddy-copy
printf %s "$1" > /data/Caddyfile
/data/caddy-copy adapt --config /data/Caddyfile > /data/adapted.json
listens=$(grep -o '"listen":\\[[^]]*]' /data/adapted.json || true)
if [ "$listens" != "$2" ]; then
  echo "It may open only $2, and these settings say $listens."
  exit 1
fi
exec /data/caddy-copy run --config /data/Caddyfile`;

const containerOptions = (name: string, settings: string, port: number, secondsToLive: number) => [
  "run",
  "--rm",
  ...["--name", name],
  ...["--timeout", String(secondsToLive)],
  ...["--pull", "never"],
  ...["--cpus", "1"],
  ...["--memory", "256m"],
  ...["--memory-swap", "256m"],
  ...["--pids-limit", "128"],
  // The app listens at 127.0.0.1 of this computer, and only from here can the proxy reach it.
  ...["--network", "host"],
  "--http-proxy=false",
  ...["--cap-drop", "all"],
  ...["--security-opt", "no-new-privileges"],
  ...["--user", "65534:65534"],
  "--read-only",
  // The key of the certificate stands here, in memory, and is gone with the container.
  ...["--tmpfs", "/data:rw,exec,mode=1777,size=100m"],
  ...["--volume", `${settings}:${settingsPlace}:ro`],
  // `podman logs` reads it below, on every computer.
  ...["--log-driver", "k8s-file"],
  ...["--entrypoint", "sh"],
  image,
  ...["-c", command, "proxy-test", ownSettings(port), `"listen":["127.0.0.1:${port}"]`],
];

/** Below the ports that the system gives out by itself. One of those could go to another program before the proxy has it. */
async function freePort(): Promise<number> {
  const port = randomInt(20_000, 32_000);
  const server = createServer();
  try {
    await once(server.listen(port, "127.0.0.1"), "listening");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EADDRINUSE") {
      return freePort();
    }
    throw error;
  }
  server.close();
  await once(server, "close");
  return port;
}

/**
 * Starts the proxy with this file of settings, by its full path. It holds one site, without a port or
 * an address to listen at. Rejects with what the proxy said when it does not come up, and then no container is left.
 */
export async function startProxy(
  settings: string,
  { port: wanted, secondsToLive = 90 }: ProxyOptions = {},
): Promise<Proxy> {
  const port = wanted ?? (await freePort());
  const name = `proxy-test-${randomUUID()}`;
  let ended: string | undefined;
  const over = call("podman", containerOptions(name, settings, port, secondsToLive)).then(({ output }) => {
    ended = output;
  });
  // By its name: other containers of this computer are none of our business.
  const stop = async () => {
    await call("podman", ["rm", "--force", "--ignore", "--volumes", "--time", "0", name]);
    await over;
  };
  const end = performance.now() + secondsToStart * 1000;
  let said = "";
  while (ended === undefined && performance.now() < end) {
    said = (await call("podman", ["logs", name])).output;
    // It listens, and has the certificate for its site.
    if (said.includes("serving initial configuration") && said.includes("certificate obtained successfully")) {
      const { code, output: root } = await call("podman", [
        ...["exec", name, "cat", "/data/caddy/pki/authorities/local/root.crt"],
      ]);
      if (code === 0) {
        return { name, port, root, stop };
      }
    }
    await sleep(100);
  }
  const problem = ended === undefined ? `was not ready after ${secondsToStart} seconds` : "ended before it was ready";
  const output = ended ?? said;
  await stop();
  throw new Error(`${name} with the settings ${settings} ${problem}. It said:\n${indent(output)}`);
}
