// Speaks to a server over a real connection, so that a test sends exactly what it says.
import { once } from "node:events";
import { type AddressInfo, connect, createServer } from "node:net";

export async function freePort(): Promise<number> {
  const other = createServer().listen(0, "::");
  await once(other, "listening");
  const { port } = other.address() as AddressInfo;
  await new Promise((closed) => other.close(closed));
  return port;
}

/** What comes back for this text until the connection ends, or the code of the system. */
export function send(port: number, text: string, host = "127.0.0.1"): Promise<string> {
  return new Promise((resolve) => {
    let received = "";
    const socket = connect(port, host, () => socket.write(text));
    socket.setEncoding("utf8");
    socket.on("data", (part) => {
      received += part;
    });
    socket.on("error", (error) => resolve("code" in error ? String(error.code) : error.message));
    socket.on("close", () => resolve(received));
  });
}
