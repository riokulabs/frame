// A server that says exactly the bytes that a test gives it, and keeps what it hears.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { type AddressInfo, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { createServer as createTlsServer, type TlsOptions } from "node:tls";

const folder = mkdtempSync(join(tmpdir(), "calls-"));
process.once("exit", () => rmSync(folder, { recursive: true, force: true }));
export const authorityFile = join(folder, "authority.pem");

/** Made anew for each run, so no key is in the repo. */
function certificate(name: string, ...more: string[]): { key: string; cert: string } {
  const [keyout, out] = [join(folder, `${name}.key`), join(folder, `${name}.pem`)];
  const newKey = "req -x509 -nodes -days 2 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1".split(" ");
  execFileSync("openssl", [...newKey, "-subj", `/CN=${name}`, "-keyout", keyout, "-out", out, ...more], {
    stdio: "pipe",
  });
  return { key: readFileSync(keyout, "utf8"), cert: readFileSync(out, "utf8") };
}
certificate("authority");
const signed = ["-CA", authorityFile, "-CAkey", join(folder, "authority.key"), "-addext", "basicConstraints=CA:FALSE"];
const names = "subjectAltName=DNS:shop.example.com,IP:127.0.0.1";
export const right = certificate("right", ...signed, "-addext", names);
export const otherName = certificate(
  "other",
  ...signed,
  "-addext",
  "subjectAltName=DNS:other.example.com,IP:127.0.0.2",
);
export const onlyName = certificate("only-name", ...signed, "-addext", "subjectAltName=DNS:shop.example.com");
export const unknown = certificate("unknown", "-addext", names);

export interface TestServer {
  readonly port: number;
  /** All that was heard, unpacked from TLS. */
  heard: string;
  /** How many connections there were. */
  count: number;
  /** Ends once every connection is closed. */
  allClosed(): Promise<void>;
}

/** `answer` gets the socket once a request, or its beginning, is there. */
export async function serve(
  t: TestContext,
  answer: (socket: Socket) => void,
  tls?: TlsOptions,
  host = "127.0.0.1",
): Promise<TestServer> {
  const open = new Set<Promise<unknown>>();
  const sockets = new Set<Socket>();
  const server = tls ? createTlsServer({ ...tls }) : createServer();
  const result = { heard: "", count: 0 };
  server.on("connection", (socket: Socket) => {
    result.count += 1;
    sockets.add(socket);
    open.add(new Promise((resolve) => socket.once("close", resolve)));
  });
  server.on(tls ? "secureConnection" : "connection", (socket: Socket) => {
    socket.on("error", () => {});
    socket.once("data", () => answer(socket));
    socket.on("data", (bytes) => {
      result.heard += bytes.toString("latin1");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  t.after(() => {
    for (const socket of sockets) {
      socket.destroy();
    }
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return Object.assign(result, {
    port,
    allClosed: async () => {
      await Promise.all(open);
    },
  });
}

/** Says a whole answer at once. */
export const saying =
  (head: string, body: string | Uint8Array = "") =>
  (socket: Socket): void => {
    socket.write(`HTTP/1.1 ${head.replaceAll("\n", "\r\n")}\r\n\r\n`);
    socket.write(body);
  };
/** The same with the length of the body. */
export const sayingAll = (body: string | Uint8Array, status = "200 OK", more = "") =>
  saying(`${status}\ncontent-length: ${Buffer.from(body as string).length}${more}`, body);
