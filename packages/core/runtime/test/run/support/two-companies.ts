// One running app that serves two companies, Acme and Birch, with projects of the same names. People sign in with a cookie.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type { TestContext } from "node:test";
import { addMember, createWorkspace } from "@unpublished/control-plane";
import { makeTokenStore, roleStore, TokenKeyRing } from "@unpublished/data";
import {
  accountsOf,
  expand,
  makeTestDatabase,
  openDatabase,
  openDirectory,
  readHistory,
  type Session,
  tokenKeysOf,
} from "@unpublished/database";
import { scheduleTimes } from "@unpublished/jobs";
import { partsOn, tablesFor } from "../../../src/open/open.ts";
import { prepareApp } from "../../../src/prepare/prepare.ts";
import { restPlugin } from "../../support/app-with-rest.ts";
import { atEnd } from "../../support/at-end.ts";
import { production } from "../../support/example-app.ts";
import { development, freePort, get, run, runs, variablesFor } from "../../support/started-app.ts";
import { first, server, setup, watched } from "../../support/watched-server.ts";
import { appOf, chosen, hashOf } from "./people-app.ts";

const ofSender = "secret-that-the-sender-has";
const password = "a long password";
const known = ["lead", "worker"];
export const collection = (name: string, ...more: readonly object[]) => ({
  ...{ format: 1, id: `col_${name}`, name, plural: `${name}s`, scope: "workspace" },
  fields: [
    { id: `fld_${name}_name`, name: "name", type: "string", required: true, personal: false },
    { id: `fld_${name}_amount`, name: "amount", type: "integer", required: true, personal: false },
    ...more,
  ],
});
const files = {
  "schema/project.json": JSON.stringify(collection("project")),
  "schema/payment.json": JSON.stringify(collection("payment")),
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const all = ["project.create", "project.read", "payment.create", "payment.read", "payment.pay", "payment.show", "project.enqueue", "core.token.create", "core.member.read"];
    export const lead = defineRole("lead", { grants: all.map((right) => allow(right)) });
    export const worker = defineRole("worker", { grants: [allow("project.read"), allow("payment.show")] });
    export const site = defineRole("site", { grants: [allow("project.read")] });
    export const sender = defineRole("sender", { grants: ["payment.create", "payment.read", "payment.receive"].map((right) => allow(right)) });`,
  "routes/all.ts": `import { integer, load, redirect, route, service, signature, signed, singleton, string, unchecked } from "@unpublished/sdk";
    export const made = singleton("made", { create: () => ({ count: 0 }) });
    export const money = service("money", ({ data, use }) => ({
      async total() { use(made).count += 1; return [await data.project!.count(), await data.project!.sum("amount")]; },
    }));
    const project = load("project", { params: ["project"], get: ({ params, data }) => data.project!.get(params.project) });
    export const hello = route("GET /hello", { from: "anyone", handle: () => ["hello"] });
    export const totals = route("GET /totals", { handle: ({ use }) => use(money).total() });
    export const one = route("GET /one/:project", { load: [project], handle: ({ project }) => [project.name, project.amount] });
    export const moved = route("GET /moved/:project", { handle: ({ params }) => redirect("/one/" + params.project) });
    export const link = route("GET /link/:project", { handle: ({ params, linkTo }) => [linkTo("/one/" + params.project)] });
    export const where = route("GET /where", { from: "anyone", handle: ({ linkTo }) => [linkTo("/shown")] });
    export const shown = route("GET /shown", {
      from: "anyone", runsAs: "site", handle: async ({ data }) => [await data.project!.sum("amount")] });
    export const pay = route("POST /pay", {
      writes: ["payment"], action: "payment.pay", body: { name: string({ required: true }), amount: integer({ required: true }) },
      handle: async ({ body, data }) => [(await data.payment.create(body)).id],
    });
    export const paid = route("POST /paid", {
      from: signed(signature({ header: "X-Sender", encoding: "hex" }), { secret: "env:SENDER_SECRET" }),
      body: unchecked<{ id: string; company: string; amount: number }>(),
      workspace: ({ body }) => body.company, once: ({ body }) => body.id,
      runsAs: "sender", action: "payment.receive", writes: ["payment"],
      handle: async ({ body, data, linkTo }) => {
        await data.payment.create({ name: body.id, amount: body.amount });
        return [linkTo("/shown")];
      },
    });`,
  "jobs/tally.ts": `import { id, integer, job, route, string } from "@unpublished/sdk";
    const told: Record<string, unknown>[] = [];
    export const tally = job("project.tally", {
      input: { links: integer({ required: true }) },
      async run({ input, data, workspace, linkTo }) {
        told.push({ begun: workspace });
        // With 2 links, it goes on only once a job of another company runs beside it.
        while (input.links === 2 && new Set(told.map(({ begun }) => begun).filter(Boolean)).size < 2) {
          await new Promise((next) => setTimeout(next, 20));
        }
        const links = Array.from({ length: input.links }, () => linkTo("/shown"));
        told.push({ workspace, sum: await data.project!.sum("amount"), link: links[0] });
      },
    });
    export const enqueue = route("POST /enqueue", {
      writes: [], action: "project.enqueue",
      body: { links: integer({ required: true }), after: integer({ required: true }), note: string() },
      handle: async ({ body: { links, after }, later }) => later(tally, { links }, after ? { after: \`\${after} seconds\` } : {}),
    });
    // Only a newer release has the job "project.fresh".
    export const fresh = job(process.env.RELEASE === "new" ? "project.fresh" : "project.stale", {
      input: { links: integer({ required: true }) },
      run: ({ workspace }) => { told.push({ workspace, isFresh: true }); },
    });
    // It reads every payment, and not everybody who starts it may.
    export const show = job("payment.show", {
      runsAs: "sender", input: { payment: id("payment", { required: true }) },
      async run({ input, data, workspace }) {
        told.push({ workspace, name: (await data.payment!.get(input.payment)).name });
      },
    });
    export const showing = route("POST /show", {
      writes: [], action: "payment.show", body: { payment: string({ required: true }) },
      handle: async ({ body, later }) => later(show, { payment: body.payment }),
    });
    export const heard = route("GET /told", { from: "anyone", limit: "1000 per minute", handle: () => told });`,
  ...restPlugin(),
};
/** Ana is in both, with more rights in Acme. Ben is only in Acme, and Kim only in Birch. */
const members = [
  ["ana", "acme", "lead"],
  ["ana", "birch", "worker"],
  ["ben", "acme", "lead"],
  ["kim", "birch", "lead"],
] as const;
type Name = (typeof members)[number][1];
/** The projects P1 to P5 have this much, times their number. */
export const amounts = { acme: 1, birch: 10 } as const;

export interface Sent {
  readonly cookie?: string;
  readonly token?: string;
  readonly body?: object;
  /** Absent: POST with a body, and GET without one. */
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
}
const headersOf = (
  port: number,
  own: string,
  { cookie, token, body, headers }: Sent,
): Readonly<Record<string, string>> => ({
  ...{ Host: `localhost:${port}`, Origin: `http://localhost:${port}` },
  Cookie: [own, cookie].filter(Boolean).join("; "),
  ...(token !== undefined && { Authorization: `Bearer ${token}` }),
  ...(body !== undefined && { "Content-Type": "application/json" }),
  ...headers,
});
const askAt =
  (port: number, own: string) =>
  async (path: string, sent: Sent = {}) => {
    const { body, method = body ? "POST" : "GET" } = sent;
    const answer = await get(port, path, headersOf(port, own, sent), method, body ? JSON.stringify(body) : "");
    return { ...answer, json: answer.body === "" ? undefined : JSON.parse(answer.body) };
  };
/** All that an answer sets, as a browser sends them back. */
const cookieIn = ({ headers }: Awaited<ReturnType<typeof get>>) =>
  (headers["set-cookie"] ?? assert.fail("no cookie")).map((one: string) => one.split(";", 1)[0]).join("; ");

async function emptyDatabase(t: TestContext): Promise<string> {
  const { name, remove } = await makeTestDatabase({ ...setup, name: first });
  atEnd(t, remove);
  return name;
}

/** `more`: settings of the app that answers. `other`: files that it has too. */
export async function twoCompanies(
  t: TestContext,
  more: Readonly<Record<string, string>> = {},
  other: Readonly<Record<string, string>> = {},
) {
  const [name, controlName] = [await emptyDatabase(t), await emptyDatabase(t)];
  const plugins = ["people", "@unpublished/edge-rest"];
  const app = await appOf({ ...chosen, plugins }, undefined, { ...files, ...other });
  const past = await readHistory(app);
  assert.ok(past.ok);
  const { history } = past;
  const expanded = await expand({ database: { ...setup, name }, controlName, history });
  assert.ok(expanded.ok, JSON.stringify(expanded));
  const way = await watched(t, server);
  const variables = {
    ...variablesFor(name, way.port),
    ...{ APP__CORE__WORKSPACES: "many", APP__CORE__CONTROL_DATABASE_NAME: controlName, SENDER_SECRET: ofSender },
  };
  const database = await openDatabase({ ...setup, name });
  atEnd(t, () => database.close());
  const directory = await openDirectory({ ...setup, name: controlName, max: 1 });
  atEnd(t, () => directory.close());
  const create = async (company: string) => {
    const outcome = await createWorkspace(directory, database, company, scheduleTimes);
    assert.ok(outcome.ok, JSON.stringify(outcome));
    return outcome.workspace.id;
  };
  const companies = { acme: await create("acme"), birch: await create("birch") };

  const control = await openDatabase({ ...setup, name: controlName, max: 2 });
  atEnd(t, () => control.close());
  const users = await accountsOf(control).transaction(async (rows) => {
    const made: Record<string, string> = {};
    for (const person of ["ana", "ben", "kim"]) {
      made[person] = await rows.addUser(`${person}@example.com`);
      await rows.setPassword(String(made[person]), hashOf(password));
    }
    return made;
  });
  const ids = new Map<string, string>();
  for (const [person, company, role] of members) {
    const member = { user: String(users[person]), roles: [role], known };
    ids.set(`${person} ${company}`, await addMember(database, companies[company], member));
  }

  const start = async (changed: Readonly<Record<string, string>> = {}) => {
    const port = await freePort();
    const running = run(t, app, port, { ...variables, ...development, ...changed });
    await running.said(runs);
    return { ...running, port };
  };
  /** Another process, on a server. Only a token gets in there. */
  const inProduction = async (more: Readonly<Record<string, string>> = {}) => {
    const { port } = await start({ ...production, APP__CORE__ENVIRONMENT: "production", ...more });
    return askAt(port, "");
  };
  /** In development, only whoever has the cookie of its link gets an answer. */
  const askable = async (changed?: Readonly<Record<string, string>>) => {
    const { port, output } = await start(changed);
    const [link = assert.fail(output.stderr)] = /\/\.try\/\S+/.exec(output.stderr) ?? [];
    const own = cookieIn(await get(port, link));
    return { port, output, ask: askAt(port, own), headers: (sent: Sent) => headersOf(port, own, sent) };
  };
  const { port, output, ask, headers } = await askable(more);
  /** A new person, in this company. With `knownUser`, a new member for somebody who can sign in already. */
  const hire = async (person: string, company: Name, role: string, knownUser?: string) => {
    const add = () =>
      accountsOf(control).transaction(async (rows) => {
        const made = await rows.addUser(`${person}@example.com`);
        await rows.setPassword(made, hashOf(password));
        return made;
      });
    const user = knownUser ?? (await add());
    const member = await addMember(database, companies[company], { user, roles: [role], known });
    ids.set(`${person} ${company}`, member);
    return { user, member };
  };
  const signIn = async (person: string) =>
    cookieIn(await ask("/.auth/sign-in", { body: { address: `${person}@example.com`, password } }));

  const prepared = await prepareApp(app, { ...variables, ...development });
  assert.ok(prepared.ok && prepared.value.database, JSON.stringify(prepared));
  const tokenKeys = new TokenKeyRing((isFirst) => tokenKeysOf(control, isFirst), assert.fail, true);
  await tokenKeys.start();
  const { runner } = partsOn(database, prepared.value, tablesFor(prepared.value, prepared.value.database.engine), {
    ...{ principalsOf: roleStore.principalsOf, report: () => {}, tokens: makeTokenStore(database, tokenKeys) },
  });
  /** As the command line does it, for whoever leads the company. */
  const act = async (company: Name, action: string, input: object) => {
    const member = String(ids.get(company === "acme" ? "ben acme" : "kim birch"));
    const asker = { kind: "member", member } as const;
    const answer = await runner.runAction({ workspaceId: companies[company], asker, action, input, cause: "command" });
    assert.ok(answer.ok, JSON.stringify(answer));
    return answer.output;
  };
  const tokenFor = async (company: Name, scope: "everything" | "read" = "everything") =>
    String((await act(company, "core.token.create", { name: "shop", scope }))["secret"]);
  const projects: Record<Name, string[]> = { acme: [], birch: [] };
  for (const company of ["acme", "birch"] as const) {
    for (const number of [1, 2, 3, 4, 5]) {
      const made = await act(company, "project.create", { name: `P${number}`, amount: number * amounts[company] });
      projects[company].push(String(made["id"]));
    }
  }
  const change = <T>(company: Name, what: (session: Session) => Promise<T>) =>
    database.transaction(companies[company], what);
  return {
    ...{
      ask,
      headers,
      hire,
      control,
      act,
      output,
      signIn,
      tokenFor,
      projects,
      companies,
      create,
      directory,
      inProduction,
      change,
      port,
    },
    /** One more process of the same app. */
    another: (changed?: Readonly<Record<string, string>>) => askable(changed),
    /** Cuts every connection of the app to the control database, until it is told that it is back. */
    cutControl: (isAway: boolean) => way.awayFrom(isAway ? controlName : undefined),
    /** A message with the right signature. */
    send(path: string, body: object, asks = ask) {
      const signed = createHmac("sha256", ofSender).update(JSON.stringify(body)).digest("hex");
      return asks(path, { body, headers: { "X-Sender": signed } });
    },
    /** The member leaves this company alone. */
    remove: (person: string, company: Name) =>
      change(company, ({ build, run: write, workspaceId }) =>
        write(
          build
            .updateTable("sys_member")
            .set({ state: "inactive" })
            .where("workspace_id", "=", workspaceId)
            .where("id", "=", String(ids.get(`${person} ${company}`))),
        ),
      ),
    /** The names of all payments, sorted, and what they come to. */
    payments: (company: Name) =>
      database.read(companies[company], async ({ build, rows, workspaceId }) => {
        const query = build.selectFrom("payment").select(["name", "amount"]).where("workspace_id", "=", workspaceId);
        const all = await rows(query, { name: "text", amount: "integer" });
        return {
          names: all.map(({ name }) => String(name)).toSorted(),
          sum: all.reduce((sum, { amount }) => sum + Number(amount), 0),
        };
      }),
  };
}

type Answer = { readonly status?: number | undefined; readonly json?: { readonly code?: string } };
export const codeOf = ({ status, json }: Answer) => [status, json?.code];
