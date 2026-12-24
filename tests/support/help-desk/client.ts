// Speaks to the help desk as a program of somebody else would. For tests only.
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { once } from "node:events";
import { request } from "node:http";
import { createServer } from "node:net";
import { fixOf } from "@unpublished/contracts";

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

/**
 * Starts something at a port that `choose` gives. Until it listens, another program can take that port: then, and only
 * then, it starts again with another one.
 */
export async function atFreePort<Started>(
  start: (port: number) => Promise<Started>,
  choose: () => Promise<number> = freePort,
): Promise<{ readonly port: number; readonly started: Started }> {
  for (let attempt = 1; ; attempt += 1) {
    const port = await choose();
    try {
      return { port, started: await start(port) };
    } catch (error) {
      const isTaken = error instanceof Error && error.message.includes(`, port ${port}: EADDRINUSE.`);
      if (!isTaken || attempt === 5) {
        throw error;
      }
    }
  }
}

export interface Sent {
  readonly method?: string;
  readonly path?: string;
  readonly body?: object;
  readonly headers?: Readonly<Record<string, string>>;
}
/** `fetch` sets `Host` and `Origin` itself. */
export const sender =
  (port: number) =>
  async ({ method = "POST", path = "/api/v1/tickets", body, headers }: Sent) => {
    const sent = request({
      ...{ host: "127.0.0.1", port, path, method },
      headers: { "Content-Type": "application/json", ...headers },
    });
    sent.end(JSON.stringify(body));
    const [response] = await once(sent, "response");
    const text = Buffer.concat(await response.toArray()).toString();
    const { date: _, connection: _c, "keep-alive": _k, "content-length": _l, ...others } = response.headers;
    return { status: response.statusCode, headers: others, text };
  };

export const ana = { Authorization: "Bearer ana" };
export const tom = { Authorization: "Bearer tom" };
export const forAll = { "x-content-type-options": "nosniff", "cache-control": "no-store" };

/** A failure without its number, which is new each time, and without `fix`, which is that of its code. */
export function failureIn(text: string) {
  const { request: number, fix, ...others } = JSON.parse(text);
  assert.match(number, /^[0-9a-f]{32}$/);
  assert.equal(fix, fixOf(others.code));
  return others;
}
