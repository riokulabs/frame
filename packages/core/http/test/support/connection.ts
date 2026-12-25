// Speaks to a server over a real connection, so that a test sends exactly what it says.
import { connect } from "node:net";

export { freePort } from "../../../../../tests/shared/free-port.ts";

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
