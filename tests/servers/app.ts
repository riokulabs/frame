// The app that each server gets, without a database: these tests are about the way in and out. An app from a folder has the
// same `fetch` and the same `listener` (packages/core/runtime/test/run/fetch.db-test.ts).
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import type { EdgeAnswer, EdgeRequest } from "@unpublished/contracts";
import { type HttpServer, makeServer } from "@unpublished/http";

export interface App {
  readonly server: HttpServer;
  /** Whoever opens it gets the cookie of a developer, once for each app. */
  readonly link: string;
}

/** `port` is that of the server around it. */
export function makeApp(port: number): App {
  /** What the app noticed. `/api/app/seen` gives it. */
  const seen: string[] = [];
  const server = makeServer<string>({
    core: { host: "127.0.0.1", port, workspaces: "one", allowOrigins: [], workspaceHeader: false, bodyLimit: 1_000 },
    inDevelopment: true,
    signInCookies: [],
    edges: [{ key: "app", answers: ["/api/app"], answer: async (_, request) => answer(request, seen) }],
    whoAsks: async () => ({ kind: "nobody", code: "auth.required" }),
    find: async () => ({ id: "one" }),
    memberOf: async (user) => user,
    contextOf: () => ({
      ...{ settings: { get: () => assert.fail() }, use: () => assert.fail(), find: () => assert.fail() },
      ...{ get: () => assert.fail(), history: () => assert.fail() },
      ...{ run: () => assert.fail(), failureOf: () => undefined },
      actions: { catalog: [], checkInput: () => assert.fail(), riskOf: () => assert.fail() },
      described: { actions: [], collections: [], settings: {} },
    }),
    signingIn: {
      accounts: {
        ...{ askToSignUp: () => assert.fail(), askForNewPassword: () => assert.fail(), lookAt: () => assert.fail() },
        ...{ finish: () => assert.fail(), signOut: async () => {} },
        async signIn(_address, _password, { sender }) {
          seen.push(`sign-in from ${sender}`);
          return { ok: true, user: "ada", secret: "s".repeat(43), known: "k".repeat(43) };
        },
        whoAsks: async () => ({ user: "ada", proven: true }),
      },
      sendMail: () => assert.fail(),
      seenMember: () => assert.fail(),
    },
    report: (entry) => seen.push("error" in entry ? `${entry.event}: ${String(entry.error)}` : entry.event),
  });
  server.running();
  return { server, link: /\/\.try\/\S+/u.exec(server.window ?? "")?.[0] ?? assert.fail() };
}

const ofJson = { "content-type": "application/json" };
const ofText = { "content-type": "text/plain" };

async function answer({ path: [what], query, json, signal }: EdgeRequest, seen: string[]): Promise<EdgeAnswer> {
  switch (what) {
    case "seen":
      return { status: 200, headers: ofJson, body: JSON.stringify(seen) };
    case "list":
      return { status: 200, headers: { ...ofJson, etag: '"7"' }, body: JSON.stringify(query) };
    case "change":
    case "parsed":
      return { status: 201, headers: { ...ofJson, location: "/api/app/7" }, body: JSON.stringify(await json()) };
    case "stream":
      return { status: 200, headers: ofText, body: pieces(["one,", "two,", "three"]) };
    case "broken":
      return { status: 200, headers: ofText, body: pieces(["half", new Error("broken")]) };
    case "endless":
      return { status: 200, headers: ofText, body: endless(seen) };
    case "slow":
      seen.push("slow begins");
      await new Promise((resolve) => signal.addEventListener("abort", resolve));
      seen.push("slow ends");
      throw signal.reason;
    default:
      throw new Error("The password is hunter2");
  }
}

async function* pieces(all: readonly (string | Error)[]) {
  for (const piece of all) {
    await pause(20);
    if (piece instanceof Error) {
      throw piece;
    }
    yield Buffer.from(piece);
  }
}
async function* endless(seen: string[]) {
  try {
    while (true) {
      yield Buffer.from("more ");
      await pause(5);
    }
  } finally {
    seen.push("endless ends");
  }
}
