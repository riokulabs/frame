// Asks an app over a connection to its server, and with a Request that a program hands in.
import { once } from "node:events";
import { request as connectTo, createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import type { TestContext } from "node:test";
import type { HttpServer } from "../../src/server/server.ts";

export interface Asked {
  readonly method?: string;
  /** As it goes over the connection. */
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | readonly string[];
}
export interface Answer {
  readonly status: number;
  /** All that may not differ between the two ways. Each value of one that stands more than once. */
  readonly headers: Readonly<Record<string, readonly string[]>>;
  readonly body: string;
}

const mayDiffer = ["date", "connection", "keep-alive", "transfer-encoding"];

function headersOf(entries: Iterable<readonly [string, string]>): Answer["headers"] {
  const kept = [...entries]
    .map(([name, value]) => [name.toLowerCase(), value] as const)
    .filter(([name]) => !mayDiffer.includes(name));
  return Object.fromEntries(
    kept.map(([name]) => [name, kept.filter(([other]) => other === name).map(([, value]) => value)]),
  );
}

export function overConnection(port: number, { method = "GET", path, headers = {}, body }: Asked): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const sent = connectTo({
      host: "127.0.0.1",
      port,
      method,
      path,
      headers: { host: `localhost:${port}`, ...headers },
    });
    sent.on("error", reject).on("response", async (answer) => {
      const { statusCode: status = 0, rawHeaders } = answer;
      const pairs = Array.from({ length: rawHeaders.length / 2 }, (_, index) => {
        const [name = "", value = ""] = rawHeaders.slice(index * 2, index * 2 + 2);
        return [name, value] as const;
      });
      resolve({ status, headers: headersOf(pairs), body: await text(answer) });
    });
    for (const piece of typeof body === "string" ? [body] : (body ?? [])) {
      sent.write(piece);
    }
    sent.end();
  });
}

/** The port of a server that a program has already. */
export async function serverOf(t: TestContext, answer: RequestListener): Promise<number> {
  const server = createServer(answer).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return (server.address() as AddressInfo).port;
}

export function requestFor(port: number, { method = "GET", path, headers = {}, body }: Asked): Request {
  const given = Array.isArray(body) ? ReadableStream.from(body.map((piece) => Buffer.from(piece))) : body;
  const init = { method, headers, duplex: "half", ...(given !== undefined && { body: given }) };
  return new Request(`http://localhost:${port}${path}`, init as RequestInit);
}

export async function answerOf(response: Response): Promise<Answer> {
  return { status: response.status, headers: headersOf(response.headers), body: await response.text() };
}

export async function handedIn(server: HttpServer, port: number, asked: Asked, address = "127.0.0.1"): Promise<Answer> {
  return answerOf(await server.fetch(requestFor(port, asked), { address }));
}

/** A failure without the number of its request, which is another one each time. */
export const withoutNumber = ({ body, headers, ...others }: Answer) => ({
  ...others,
  headers,
  body: body.replace(/"request":"[0-9a-f]{32}"/u, '"request":""'),
});
