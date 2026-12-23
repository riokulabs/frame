// The code of an app and of plugins compiles in a folder that has nothing of the framework but `sdk` (RFC 20 rule 50).
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const files: Readonly<Record<string, string>> = {
  // The capability is declared here, and used in the two files below.
  "notify.ts": `
export interface Notify {
  send: { input: { to: string; template: string; key: string }; output: { id: string } };
}
declare module "@unpublished/sdk" {
  interface Capabilities {
    "comm.notify": Notify;
  }
}
`,
  "mail.ts": `
import { definePlugin } from "@unpublished/sdk";
import type {} from "./notify.ts";

export default definePlugin({
  key: "mail",
  provides: { "comm.notify": "1.2.0" },
  services: {
    "comm.notify": {
      async send(ctx, mail) {
        const from = ctx.settings.get<string>("from");
        return { id: from + mail.key };
      },
    },
  },
});
`,
  "auth.ts": `
import { type AccountStore, type AuthProvider, definePlugin, type PasswordCall } from "@unpublished/sdk";

const known = (store: AccountStore, { address }: PasswordCall) => store.userByAddress(address);
export const auth: AuthProvider = {
  signUp: async (_ctx, call) => ((await known(call.store, call)) === undefined ? "a secret" : undefined),
  signIn: async (_ctx, call) => (await known(call.store, call))?.passwordHash,
};
export default definePlugin({ key: "auth", provides: { "core.auth": "1.0.0" }, services: { "core.auth": auth } });
`,
  "survey.ts": `
import { defineAction, definePlugin, string, target } from "@unpublished/sdk";
import type {} from "./notify.ts";

export const invite = defineAction("survey.answer.invite", {
  summary: "Ask a customer what they think",
  input: { answer: target("survey.answer"), to: string({ required: true }) },
  output: { mail: string() },
  risk: "low",
  async run(ctx, input) {
    const { id } = await ctx.use("comm.notify").send({ to: input.to, template: "invite", key: input.answer });
    return { mail: id };
  },
});
export default definePlugin({ key: "survey", requires: { "comm.notify": "^1.0" }, actions: [invite] });
`,
  "edge.ts": `
import { type Described, type DescribedField, definePlugin, type Description } from "@unpublished/sdk";
import type { FoundRecord, Page, Question } from "@unpublished/sdk";

const open = ([, field]: [string, DescribedField]) => !field.personal;
export const first = (from: string): Question => ({ from, limit: 1 });
export function describe({ collections }: Described): Description {
  const fields = collections.flatMap((one) => Object.entries(one.fields).filter(open));
  return { ok: true, offers: [], documents: { "fields.json": JSON.stringify(fields) }, routes: [] };
}
const idOf = ({ id }: FoundRecord) => id;
export default definePlugin({
  key: "list",
  describe,
  async answer(ctx, { path }) {
    const page: Page = await ctx.find(first(path[0] ?? ""));
    return { status: 200, body: JSON.stringify(page.records.map(idOf)) };
  },
});
`,
  // The example of RFC 36, cut into functions that others can use. So each type of a request and its answer has a name.
  "ping.ts": `
import { definePlugin } from "@unpublished/sdk";
import type { ActionAnswer, ActionFailure, Actions, EdgeAnswer, EdgeContext, EdgeRequest, Failure } from "@unpublished/sdk";

export const unknown: Failure = { code: "request.unknown_address" };
export const keyOf = ({ headers }: EdgeRequest) => headers["idempotency-key"];
export const isRefused = (answer: ActionAnswer): answer is ActionFailure => !answer.ok;
export const check = (actions: Actions, input: unknown) => actions.checkInput("ticket.create", input);
export async function create(ctx: EdgeContext, request: EdgeRequest): Promise<EdgeAnswer> {
  try {
    const answer = await ctx.run("ticket.create", await request.json(), keyOf(request));
    return isRefused(answer) ? ctx.failed(answer) : { status: 201, body: JSON.stringify(answer.output) };
  } catch (error) {
    return ctx.failed(ctx.failureOf(error) ?? unknown);
  }
}
export default definePlugin({
  key: "ping",
  answer: async (ctx, request) => (request.path.length > 0 ? ctx.failed(unknown) : create(ctx, request)),
});
`,
  "actions.ts": `
import { AmountError, Decimal, defineAction, defineHook, flag, id, money, state, target, text } from "@unpublished/sdk";

export const reply = defineAction("ticket.reply", {
  summary: "Answer a ticket",
  input: { ticket: target("ticket"), body: text({ required: true }), internal: flag() },
  output: { message: id("message", { required: true }), status: state("ticket.status"), costs: money() },
  writes: ["message"],
  risk: ({ input }) => (input.internal ? "low" : "risky"),
  async run(ctx, input) {
    const message = await ctx.data("message").create({ ticket: input.ticket, body: input.body });
    return { message: message.id, costs: { amount: Decimal.from("1.5").toString(), currency: "EUR" } };
  },
});
export const noReply = defineHook("legal.no-reply", {
  on: "ticket.reply",
  at: "before",
  async run(ctx, { refuse }) {
    if (ctx.now > "2027") refuse("This ticket is under legal hold.");
  },
});
export const isAmount = (error: unknown) => error instanceof AmountError && error.code;
`,
  "access.ts": `
import { allow, defineAttribute, defineRestriction, defineRole, except, field, related } from "@unpublished/sdk";

export const teams = defineAttribute("teams", {
  from: "team",
  where: ({ record, principal }) => related(record, "seat.team").some((seat) => seat.member.eq(principal.member)),
});
const where = ({ record, principal }: Parameters<NonNullable<Parameters<typeof allow>[1]>["where"] & {}>[0]) =>
  record.team.in(principal.teams);
export const agent = defineRole("agent", { grants: [allow("ticket.read", { where, fields: except("notes") })] });
export const leadsOnly = defineRestriction("ticket.read", {
  must: ({ record, principal }) => record.confidential.eq(false).or(field(record, "lead").eq(principal.member)),
  message: "Only the lead of a confidential ticket can see it",
});
`,
};

/** One mistake in each line. The compiler has to refuse every one. */
const mistakes = [
  'import type { Level } from "@unpublished/contracts";',
  'import { prepareApp } from "@unpublished/runtime";',
  // Names of contracts that only the framework needs.
  ...["readRule", "watchRules", "watchDefinitions", "readJson", "divideExactly", "safeText"].map(
    (name) => `import { ${name} } from "@unpublished/sdk";`,
  ),
  // `Asker`: an edge does not see who asks.
  ...["LoadedApp", "AppConfig", "PluginManifest", "Promises", "LockFile", "Asker", "PasswordCheck"].map(
    (name) => `import type { ${name} } from "@unpublished/sdk";`,
  ),
  'export const a = (ctx: PluginContext) => ctx.use("comm.notifi");',
  'export const b = (ctx: PluginContext) => ctx.use("comm.notify").send({ to: "a" });',
  'export const c = (ctx: PluginContext) => ctx.use("comm.notify").send(mail).then(({ id }) => id.nothing);',
  'export const d = definePlugin({ key: "d", services: { "comm.notify": {} } });',
  // Only the framework calls whoever signs people in.
  'export const h = (ctx: PluginContext) => ctx.use("core.auth");',
  // An edge gets neither who asks nor the workspace, and its answer has a status.
  "export const e = (ctx: EdgeContext) => ctx.principal;",
  "export const f = (ctx: EdgeContext) => ctx.workspace;",
  "export const g = (): EdgeAnswer => ({});",
];
const head = `import { definePlugin, type EdgeAnswer, type EdgeContext, type PluginContext } from "@unpublished/sdk";
import type {} from "./notify.ts";
declare const mail: { to: string; template: string; key: string };
`;

const compiler = join(dirname(fileURLToPath(import.meta.resolve("typescript/package.json"))), "bin/tsc");
let folder = "";
before(async () => {
  folder = await mkdtemp(join(tmpdir(), "sdk-"));
  await mkdir(join(folder, "node_modules/@unpublished"), { recursive: true });
  await symlink(join(import.meta.dirname, ".."), join(folder, "node_modules/@unpublished/sdk"));
  await writeFile(join(folder, "package.json"), '{ "type": "module" }');
  const all = { ...files, "mistakes.ts": head + mistakes.join("\n") };
  await Promise.all(Object.entries(all).map(([name, code]) => writeFile(join(folder, name), code)));
});
after(() => rm(folder, { recursive: true }));

/** Compiles as an author who publishes a package: with its types, and without looking into ours. */
function compile(names: readonly string[]): Promise<string[]> {
  const options = ["--strict", "--pretty", "false", "--target", "es2024", "--module", "nodenext", "--types", ""];
  options.push("--declaration", "--outDir", "dist", "--rewriteRelativeImportExtensions");
  return new Promise((resolve) => {
    execFile(process.execPath, [compiler, ...options, ...names], { cwd: folder }, (_error, stdout) =>
      resolve(stdout.split("\n").filter((line) => /^\S/.test(line))),
    );
  });
}

test("the code of an app, two plugins with a capability, one that signs people in and two edges compile against `sdk` alone", async () => {
  assert.deepEqual(await compile(Object.keys(files)), []);
  const types = await Promise.all(
    Object.keys(files).map((name) => readFile(join(folder, "dist", name.replace(".ts", ".d.ts")), "utf8")),
  );
  assert.ok(!types.join("").includes("contracts"), "their own types name a package that they do not have");
});

test("a name that authors do not need is not there, and neither is any other package of the framework", async () => {
  const before = head.split("\n").length;
  const refused = (await compile(["mistakes.ts"])).map(
    (line) => mistakes[Number(/^mistakes\.ts\((\d+),/.exec(line)?.[1]) - before] ?? line,
  );
  assert.deepEqual([...new Set(refused)], mistakes);
});
