// Somebody who asks an app over a connection, and what has to be the same in each server.
import assert from "node:assert/strict";
import { type IncomingMessage, request } from "node:http";
import type { TestContext } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { type App, makeApp } from "./app.ts";

interface Asked {
  readonly method?: string;
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}
/** An app inside a server, where `/page` is a page of that server, and `/close` closes the app alone. */
export interface Place {
  readonly port: number;
  readonly link: string;
  /** What a proxy in front of the server always sets, whatever the caller sent. */
  readonly byProxy?: Readonly<Record<string, string>>;
  /** The headers that this server adds or leaves out by itself. Any other difference fails. */
  readonly ownHeaders?: readonly string[];
}

const ofConnection = ["date", "connection", "keep-alive", "transfer-encoding"];

function begin({ port, byProxy }: Place, { method = "GET", path, headers, body }: Asked) {
  const all = { host: `localhost:${port}`, ...headers, ...byProxy };
  const sent = request({ host: "127.0.0.1", port, method, path, headers: all, agent: false });
  sent.end(body);
  return {
    sent,
    answer: new Promise<IncomingMessage>((resolve, reject) => sent.on("response", resolve).on("error", reject)),
  };
}

export async function ask(place: Place, asked: Asked) {
  const answer = await begin(place, asked).answer;
  let body = "";
  for await (const piece of answer.setEncoding("utf8")) {
    body += piece;
  }
  const { rawHeaders } = answer;
  const names = rawHeaders.filter((_, index) => index % 2 === 0).map((name) => name.toLowerCase());
  const left = [...ofConnection, ...(place.ownHeaders ?? [])];
  // The names of the cookies have the port, so that two apps on one computer do not take those of each other.
  const valueAt = (index: number) => (rawHeaders[index * 2 + 1] ?? "").replaceAll(`-${place.port}=`, "=");
  const headers = names.flatMap((name, index) => (left.includes(name) ? [] : [[name, valueAt(index)] as const]));
  // Each failure has a number of its own.
  return {
    status: answer.statusCode,
    headers: headers.sort(),
    body: body.replace(/(?<="request":")[0-9a-f]{32}/u, ""),
  };
}

/** The headers of somebody who followed the link and signed in. */
export async function signedIn(place: Place) {
  const json = { origin: `http://localhost:${place.port}`, "content-type": "application/json" };
  const cookiesOf = ({ headers }: Awaited<ReturnType<typeof ask>>) =>
    headers
      .filter(([name]) => name === "set-cookie")
      .map(([, value]) => value.split(";", 1)[0]?.replace("=", `-${place.port}=`));
  const link = cookiesOf(await ask(place, { path: place.link }));
  const body = JSON.stringify({ address: "ada@example.com", password: "the password of Ada" });
  const asked = { method: "POST", path: "/.auth/sign-in", body };
  const madeUp = { "x-forwarded-for": "203.0.113.7", "x-real-ip": "203.0.113.7" };
  const signIn = await ask(place, { ...asked, headers: { ...json, ...madeUp, cookie: link.join("; ") } });
  const cookies = cookiesOf(signIn);
  assert.equal(cookies.length, 2, JSON.stringify(signIn));
  return { signIn, headers: { ...json, cookie: [...link, ...cookies].join("; ") } };
}

const requests: readonly Asked[] = [
  { path: "/api/app/list?a=1&a=2&b=%20" },
  { method: "HEAD", path: "/api/app/list" },
  { method: "POST", path: "/api/app/change", body: '{"name":"é"}' },
  { method: "POST", path: "/api/app/change", body: '{"name":' },
  { method: "POST", path: "/api/app/change", body: JSON.stringify("x".repeat(1_000)) },
  { path: "/api/app/stream" },
  { path: "/api/app/throws" },
];

async function answersOf(place: Place) {
  const { signIn, headers } = await signedIn(place);
  const answers: unknown[] = [signIn, await ask(place, { path: "/api/app/list" })];
  for (const asked of requests) {
    answers.push(await ask(place, { ...asked, headers }));
  }
  const { body } = await ask(place, { path: "/api/app/seen", headers });
  return [...answers, body];
}

/** Our own server, which listens itself. */
export async function ours(t: TestContext, port: number): Promise<Place> {
  const { server, link }: App = makeApp(port);
  assert.equal(await server.listen(), undefined);
  t.after(() => server.stop("now"));
  return { port, link };
}

/** Status, headers and body of each answer, and what the app saw of the sender. */
export async function sameAnswers(place: Place, own: Place): Promise<void> {
  const expected = await answersOf({ ...own, ownHeaders: place.ownHeaders ?? [] });
  assert.match(String(expected.at(-1)), /^\["server\.unknown_proxy","sign-in from 127\.0\.0\.1",/u);
  assert.deepEqual(
    expected.slice(0, -1).map((one) => (one as { status: number }).status),
    [200, 200, 200, 200, 201, 400, 413, 200, 500],
  );
  assert.deepEqual(await answersOf(place), expected);
}

/** The work for a caller who leaves ends, and nobody takes a part of an answer for all of it. */
export async function endsWithItsCaller(place: Place): Promise<void> {
  const { headers } = await signedIn(place);
  const saw = async (text: string) => {
    for (const end = performance.now() + 10_000; performance.now() < end; await pause(20)) {
      if ((await ask(place, { path: "/api/app/seen", headers })).body.includes(text)) {
        return;
      }
    }
    assert.fail(`The app never saw: ${text}`);
  };
  const slow = begin(place, { path: "/api/app/slow", headers });
  const left = assert.rejects(slow.answer);
  await saw("slow begins");
  slow.sent.destroy();
  await left;
  await saw("slow ends");
  const answer = await begin(place, { path: "/api/app/endless", headers }).answer;
  await new Promise((resolve) => answer.once("data", resolve));
  answer.destroy();
  await saw("endless ends");
  await assert.rejects(ask(place, { path: "/api/app/broken", headers }));
}

/** After the end of the app, the server around it goes on. */
export async function outlivesTheApp(place: Place): Promise<void> {
  const { headers } = await signedIn(place);
  const page = async () => (await ask(place, { path: "/page" })).body;
  assert.equal(await page(), "a page");
  assert.equal((await ask(place, { method: "POST", path: "/close" })).body, "closed");
  const { status, body } = await ask(place, { path: "/api/app/list", headers });
  assert.deepEqual([status, JSON.parse(body).code], [503, "system.busy"]);
  assert.equal(await page(), "a page");
}
