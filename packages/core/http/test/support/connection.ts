// Speaks to a server over a real connection, so that a test sends exactly what it says.
import { randomInt } from "node:crypto";
import { once } from "node:events";
import { connect, createServer } from "node:net";

/** Below the ports that the system gives out by itself. One of those could go to another test before it is opened again. */
export async function freePort(): Promise<number> {
  const port = randomInt(20_000, 32_000);
  const other = createServer();
  try {
    await once(other.listen(port, "::"), "listening");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EADDRINUSE") {
      return freePort();
    }
    throw error;
  }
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
