// An app with REST that runs, and somebody who asks it. Who asks is made up here: the token is the ID of the user. No app
// outside this package can say that.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { addMember } from "@unpublished/control-plane";
import { type Database, openDatabase } from "@unpublished/database";
import { atEnd } from "./at-end.ts";
import { appWith, example, migrated } from "./example-app.ts";
import { addressFor, development, freePort, get, run } from "./started-app.ts";
import { setup } from "./watched-server.ts";

const packages = join(import.meta.dirname, "../../../..");
const uuid = (last: string) => `019b0000-0000-7000-8000-${last.padStart(12, "0")}`;
export const [ana, tom, kim, stranger] = [uuid("a1"), uuid("b2"), uuid("c3"), uuid("d4")] as const;
/** Its halves are looked for one by one, because one of the errors has a line break between them. */
export const secret = ["Zq7vNp2x8RwLk4Hs", "Tb9mXc3yKd6fJs1g"] as const;

/** Gives what it can see of its context, and tries to use the one of the request before. */
const spy = `import { inspect } from "node:util";
let kept;
async function answer(ctx) {
  const before = kept;
  kept = ctx;
  const late = await Promise.all([
    () => before?.run("ticket.create", { name: "Late" }), () => before?.find({ from: "ticket" }),
  ].map(async (use) => use().then(() => "worked", (error) => error.message)).map((one) => one.catch(() => "nothing kept")));
  const shown = inspect(ctx, { depth: Infinity, showHidden: true, maxArrayLength: null, maxStringLength: null });
  const body = JSON.stringify({ names: Reflect.ownKeys(ctx).sort(), shown, late });
  return { status: 200, headers: { "Content-Type": "application/json" }, body };
}
export default { key: "spy", answer };`;

const files = {
  ...example,
  "app.config.json": {
    ...{ app: "helpdesk", plugins: ["@unpublished/edge-rest", "spy"] },
    settings: { rest: { off: ["team.read", "team.create"] } },
  },
  "package.json": { type: "module" },
  ...restPlugin(),
  "node_modules/spy/package.json": { type: "module" },
  "node_modules/spy/plugin.manifest.json": { format: 1, key: "spy", module: "./index.js", answers: ["/api/spy"] },
  "node_modules/spy/index.js": spy,
  "actions/ticket.ts": `import { defineAction } from "@unpublished/sdk";
    const about = { summary: "A test", input: {}, output: {}, risk: "low", writes: ["ticket"] } as const;
    export const leak = defineAction("ticket.leak", { ...about, async run(ctx) {
      await ctx.data.ticket.create({ name: "Leak" });
      throw new Error("Cannot connect with " + process.env.LEAKED + " to it");
    } });
    export const linger = defineAction("ticket.linger", { ...about, async run(ctx) {
      await ctx.data.ticket.create({ name: "Slow" });
      console.log("waiting");
      await new Promise((goOn) => process.once("goOn" as never, goOn));
      return {};
    } });`,
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const all = ["ticket.create", "ticket.read", "ticket.leak", "ticket.linger", "customer.create", "customer.read",
      "team.create", "team.read"];
    export const agent = defineRole("agent", { grants: all.map((right) => allow(right)) });
    export const guest = defineRole("guest", { grants: [allow("ticket.create"), allow("ticket.read", {
      where: ({ record, principal }) => record.createdBy.eq(principal.member) })] });
    export const lead = defineRole("lead", { grants: [allow("core.member.read")] });`,
};

/** The plugin as it was built, because an app finds its plugins below its own folder. */
export function restPlugin(): Readonly<Record<string, string>> {
  const folder = join(packages, "plugins/edge-rest");
  const code = readdirSync(join(folder, "dist"), { recursive: true, encoding: "utf8" }).filter((file) =>
    file.endsWith(".js"),
  );
  return Object.fromEntries(
    ["package.json", "plugin.manifest.json", ...code.map((file) => `dist/${file}`)].map((file) => [
      `node_modules/@unpublished/edge-rest/${file}`,
      readFileSync(join(folder, file), "utf8"),
    ]),
  );
}

/** A line on its input stops it like a signal, or lets an action go on. Two lines can arrive as one piece. */
const listener = `process.stdin.setEncoding("utf8").on("data", (lines) => {
  for (const line of lines.trim().split("\\n")) process.emit(line);
});`;
export const known = `import { runFor } from ${JSON.stringify(join(packages, "core/runtime/src/run/run.ts"))}; ${listener}
  await runFor(process.argv[1], async ({ bearer }) =>
    bearer ? { kind: "user", user: bearer } : { kind: "nobody", code: "auth.required" });`;
/** `runApp` itself, with everything that somebody could try to give it. */
export const fromOutside = `import { runApp } from "@unpublished/runtime"; ${listener}
  const whoAsks = async () => ({ kind: "user", user: ${JSON.stringify(ana)} });
  await runApp(process.argv[1], whoAsks, { whoAsks });`;

export interface Sent {
  readonly as?: string;
  readonly body?: object;
  readonly headers?: Readonly<Record<string, string>>;
}
interface Row {
  readonly name: string | null;
  readonly by: string | null;
}

/** One that is undefined is not set. */
type Variables = Readonly<Record<string, string | undefined>>;

/** `start` runs the same app once more, with these variables changed. `other` are files of the app that take the place of the usual ones, or come besides them. */
export async function started(
  t: TestContext,
  script = known,
  more: Variables = {},
  other: Parameters<typeof appWith>[0] = {},
) {
  const folder = await appWith({ ...files, ...other });
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(join(packages, "public/sdk"), join(folder, "node_modules/@unpublished/sdk"));
  const { variables, seen, statements, hasSent, holdAt, cutAt, workspaces, name, sendRaw } = await addressFor(
    t,
    await migrated(folder),
  );
  const port = await freePort();
  const secrets = { APP__CORE__APP_KEY: "env:KEY_OF_THE_APP", KEY_OF_THE_APP: secret.join("") };
  const start = async (changed: Variables = {}) => {
    const all = Object.entries({ ...development, ...variables, ...secrets, ...more, ...changed });
    const given = all.flatMap(([key, value]) => (value === undefined ? [] : [[key, value] as const]));
    const running = run(t, folder, port, Object.fromEntries(given), script);
    await running.said("helpdesk is running");
    return running;
  };
  const app = await start();
  const [workspace = assert.fail("no workspace")] = (await workspaces()).map(({ id }) => id);
  const database = await openDatabase({ ...setup, name });
  atEnd(t, () => database.close());

  async function send(method: string, path: string, { as, body, headers }: Sent = {}) {
    const all = {
      ...(as === undefined ? {} : { Authorization: `Bearer ${as}` }),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    };
    const answer = await get(port, path, all, method, body === undefined ? "" : JSON.stringify(body));
    return { ...answer, json: answer.body === "" ? undefined : JSON.parse(answer.body) };
  }
  /** Whoever has the cookie of the link hears why they may not ask. A stranger hears nothing (RFC 45 rule 22). */
  async function link() {
    const [path = assert.fail(app.output.stderr)] = /\/\.try\/\S+/.exec(app.output.stderr) ?? [];
    const [Cookie = assert.fail()] = String((await get(port, path)).headers["set-cookie"]).split(";", 1);
    return { Cookie };
  }
  return {
    ...app,
    start,
    folder,
    variables: { ...development, ...variables, ...secrets },
    name,
    link,
    port,
    seen,
    statements,
    hasSent,
    holdAt,
    cutAt,
    sendRaw,
    workspace,
    database,
    send,
    rows: () => rowsIn(database, workspace),
  };
}

/** The tickets, and the actions in the history. Adding a member is one too, but not what these tests are about. */
async function rowsIn(database: Database, workspace: string) {
  return database.read(workspace, async ({ build, rows }) => {
    const tickets = build
      .selectFrom("ticket")
      .select(["name", "created_by as by"])
      .where("workspace_id", "=", workspace)
      .orderBy("name");
    const actions = build
      .selectFrom("sys_commit")
      .select("action")
      .where("workspace_id", "=", workspace)
      .where("action", "!=", "core.role.give");
    return {
      tickets: (await rows(tickets, { name: "text", by: "id" })) as readonly Row[],
      actions: (await rows(actions, { action: "text" })).map(({ action }) => action).sort(),
    };
  });
}
interface Heard {
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly json: { readonly code?: string; readonly retry?: boolean; readonly limit?: string } | undefined;
}
/** The app could not keep up, and no limit of a route or of its author is reached. */
const isRefused = ({ json }: Heard): boolean =>
  json?.code === "system.busy" ||
  (json?.code === "limit.exceeded" && ["core.turns", "core.requestsAtOnce"].includes(json.limit ?? ""));

/**
 * Asks `count` times at the same moment. On a slow computer the app may refuse a few because it is busy. Each of those comes
 * back once, after the time that its answer names. Every other answer stays as it was. `isOnce`: this one saves nothing
 * twice, so it also comes back if the app does not know whether it was saved.
 */
export async function askedAtOnce<Answer extends Heard>(
  count: number,
  ask: (index: number) => Promise<Answer>,
  isOnce: (index: number) => boolean = () => false,
) {
  let refused = 0;
  const answers = await Promise.all(
    Array.from({ length: count }, async (_, index) => {
      const answer = await ask(index);
      const isUnknown = answer.json?.code === "system.outcome_unknown" && isOnce(index);
      if (!isRefused(answer) && !isUnknown) {
        return answer;
      }
      refused += 1;
      const seconds = isUnknown ? 1 : Number(answer.headers["retry-after"]);
      assert.ok(isUnknown || (answer.json?.retry === true && seconds > 0), "it can be sent again, and says when");
      await setTimeout(seconds * 1000);
      return ask(index);
    }),
  );
  assert.ok(refused <= count / 20, `${refused} of ${count} were refused`);
  return answers;
}

export const joined = (database: Database, workspace: string, user: string, role: string, name?: string) =>
  addMember(database, workspace, {
    ...{ user, roles: [role], known: ["agent", "guest", "lead"] },
    ...(name === undefined ? {} : { name }),
  });
export const codeOf = ({ status, json }: { readonly status?: number | undefined; readonly json: { code: string } }) => [
  status,
  json.code,
];
