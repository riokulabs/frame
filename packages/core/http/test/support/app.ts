// A server with one edge, for people and workspaces that a test knows.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { fixOf } from "@unpublished/contracts";
import { type Edge, type HttpReport, openServer, type ServerOptions } from "../../src/server/server.ts";
import { freePort, send } from "./connection.ts";

const workspaces: Readonly<Record<string, string>> = { acme: "ws-acme", other: "ws-other" };
const actions = { catalog: [], checkInput: () => assert.fail(), riskOf: () => assert.fail() };
const described = { actions: [], collections: [], settings: {} };
export const unavailable = Object.assign(new Error("ada@example.com"), { code: "workspace.unavailable" });

export const ping = (answer: Edge["answer"], routes: readonly string[] = []): Edge => ({
  ...{ key: "ping", answers: ["/api/ping"], answer, routes },
});
export const context = {
  ...{ settings: { get: () => assert.fail() }, use: () => assert.fail(), actions, described },
  ...{ find: () => assert.fail(), get: () => assert.fail(), history: () => assert.fail(), failureOf: () => undefined },
};
const ran = { ok: true, hidden: false, repeated: false } as const;

export interface Heard {
  readonly status: number;
  /** Without those of Node.js. Of one that stands more than once, each value on a line of its own. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** Ada is in `acme`. The workspace `down` cannot be used. `s` is the cookie of a sign-in. */
export async function open(t: TestContext, options: Partial<ServerOptions<string>> = {}, core: object = {}) {
  const port = await freePort();
  const calls: string[] = [];
  const asked: object[] = [];
  const reports: HttpReport[] = [];
  const opened = await openServer<string>({
    core: {
      ...{ host: "127.0.0.1", port, workspaces: "many", allowOrigins: ["https://page.example"] },
      ...{ publicUrl: "https://app.example", workspaceHeader: false, bodyLimit: 1_000, ...core },
    },
    inDevelopment: false,
    edges: [ping(async (_, { path }) => ({ status: 200, body: JSON.stringify(path) }))],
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
    contextOf: (edge, at) => {
      asked.push({ edge, workspaceId: at.workspaceId, asker: at.asker });
      return { ...context, run: async (action) => ({ ...ran, output: { action, asker: at.asker } }), ...at };
    },
    report: (entry) => reports.push(entry),
    ...options,
  });
  assert.ok(opened.ok, opened.ok ? "" : opened.problem.message);
  const { server } = opened;
  t.after(() => server.stop("now"));
  /** A request as it stands here. If `headers` promises a body and there is none, nothing says so and nothing sends it. */
  const ask = async (
    line: string,
    headers: readonly string[] = [],
    host = `localhost:${port}`,
    body = "",
  ): Promise<Heard> => {
    const text = [`${line} HTTP/1.1`, `Host: ${host}`, "Connection: close", ...headers, "", body].join("\r\n");
    return heardIn(await send(port, text));
  };
  return { server, port, calls, asked, reports, ask };
}

/** The same, and it answers. */
export async function running(...given: Parameters<typeof open>) {
  const app = await open(...given);
  app.server.running();
  return app;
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
    headers: Object.fromEntries(
      headers
        .filter(([name]) => !ofNode.includes(name))
        .map(([name]) => [name, headers.flatMap(([other, value]) => (other === name ? [value] : [])).join("\n")]),
    ),
    body: text.slice(end + 4),
  };
}

/** A failure with its number taken out, which is new for each request, and its `fix`, which is that of its code. */
export function failure({ status, headers, body }: Heard) {
  const { request, fix, ...others } = JSON.parse(body);
  assert.equal(fix, fixOf(others.code));
  assert.match(request, /^[0-9a-f]{32}$/);
  return { status, headers, body: others };
}
