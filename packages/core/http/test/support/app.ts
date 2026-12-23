// A server with one edge, for people and workspaces that a test knows.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { type HttpReport, openServer, type ServerOptions } from "../../src/server/server.ts";
import { freePort, send } from "./connection.ts";

const workspaces: Readonly<Record<string, string>> = { acme: "ws-acme", other: "ws-other" };
export const unavailable = Object.assign(new Error("ada@example.com"), { code: "workspace.unavailable" });

export interface Heard {
  readonly status: number;
  /** Without those of Node.js. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** Ada is in `acme`. The workspace `down` cannot be used. `s` is the cookie of a sign-in. */
export async function open(t: TestContext, options: Partial<ServerOptions<string>> = {}, core: object = {}) {
  const port = await freePort();
  const calls: string[] = [];
  const reports: HttpReport[] = [];
  const opened = await openServer<string>({
    core: {
      ...{ host: "127.0.0.1", port, workspaces: "many", allowOrigins: ["https://page.example"] },
      ...{ publicUrl: "https://app.example", workspaceHeader: false, ...core },
    },
    inDevelopment: false,
    edges: [{ key: "ping", answers: ["/api/ping"] }],
    signInCookies: ["s"],
    whoAsks: async ({ cookies, bearer }) => {
      calls.push("whoAsks");
      const user = cookies.s ?? bearer;
      return user === "ada" ? { kind: "user", user } : { kind: "nobody", code: "auth.sign_in_needed" };
    },
    find: async (by) => {
      calls.push("find");
      const name = by === "only" ? "acme" : "name" in by ? by.name : assert.fail();
      const id = workspaces[name];
      return name === "down" ? Promise.reject(unavailable) : id === undefined ? undefined : { id };
    },
    memberOf: async (user, id) => (id === "ws-acme" ? `member of ${user}` : undefined),
    answerOf: async ({ edge, path, workspaceId, asker, headers }) => {
      calls.push("edge");
      return { status: 200, headers, body: JSON.stringify({ edge, path, workspaceId, asker }) };
    },
    report: (entry) => reports.push(entry),
    ...options,
  });
  assert.ok(opened.ok, opened.ok ? "" : opened.problem.message);
  const { server } = opened;
  t.after(() => server.stop());
  /** The lines of a request without its end. Nothing says that a body is missing, and nothing sends it. */
  const ask = async (line: string, headers: readonly string[] = [], host = `localhost:${port}`): Promise<Heard> => {
    const text = [`${line} HTTP/1.1`, `Host: ${host}`, "Connection: close", ...headers, "", ""].join("\r\n");
    return heardIn(await send(port, text));
  };
  return { server, port, calls, reports, ask };
}

const ofNode = ["date", "connection", "content-length"];

function heardIn(text: string): Heard {
  const end = text.indexOf("\r\n\r\n");
  const [first = "", ...lines] = text.slice(0, end).split("\r\n");
  const headers = lines.map((line) => {
    const colon = line.indexOf(":");
    return [line.slice(0, colon).toLowerCase(), line.slice(colon + 2)] as const;
  });
  return {
    status: Number(first.split(" ")[1]),
    headers: Object.fromEntries(headers.filter(([name]) => !ofNode.includes(name))),
    body: text.slice(end + 4),
  };
}

/** A failure with its number taken out, which is new for each request. */
export function failure({ status, headers, body }: Heard) {
  const { request, ...others } = JSON.parse(body);
  assert.match(request, /^[0-9a-f]{32}$/);
  return { status, headers, body: others };
}
