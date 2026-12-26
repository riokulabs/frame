// A program that comes with a token over REST, in production (RFC 39 rules 6, 10, 20 and 27). A person stops the token
// in one process, and the program asks another one, which nobody has told anything. Each token is made as the command line
// does it. Over REST that needs a sign-in of the last 10 minutes: tests/fresh-sign-in.db-test.ts.
import assert from "node:assert/strict";
import { randomUUIDv7 } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { makeTokenStore, roleStore, TokenKeyRing } from "@unpublished/data";
import { openTokenKeys, type Session, stored, tokenKeysOf } from "@unpublished/database";
import { partsOn, tablesFor } from "../../src/open/open.ts";
import { prepareApp } from "../../src/prepare/prepare.ts";
import { openApp } from "../../src/run/opened-app.ts";
import { createApp } from "../../src/run/run.ts";
import { ana, askedAtOnce, codeOf, joined, known, type Sent, started, tom } from "../support/app-with-rest.ts";
import { atEnd } from "../support/at-end.ts";
import { production } from "../support/example-app.ts";
import { envFile } from "../support/opened-app.ts";
import { freePort, get, run } from "../support/started-app.ts";
import { setup } from "../support/watched-server.ts";

const inProduction = { ...production, APP__CORE__ENVIRONMENT: "production" };
const tickets = "/api/v1/tickets";
const files = {
  "package.json": { type: "module", version: "2027.1.3" },
  "app.config.json": {
    app: "helpdesk",
    plugins: ["@unpublished/edge-rest", "notes"],
    mayUse: { notes: ["ticket.read"] },
  },
  "node_modules/notes/package.json": { type: "module" },
  "node_modules/notes/plugin.manifest.json": {
    ...{ format: 1, key: "notes", module: "./index.js", routes: [{ name: "GET /twice" }, { name: "GET /go-on" }] },
    runsAs: { role: "notes.system", grants: ["ticket.read"] },
  },
  "node_modules/notes/index.js": `import { definePlugin, route } from "@unpublished/sdk";
    const names = ({ ticket }) => ticket.find({}).then(({ records }) => records.map(({ name }) => name), ({ code }) => code);
    let goOn;
    export default definePlugin({ key: "notes", contributes: [
      route("GET /twice", { async handle({ data }) {
        const first = await names(data);
        const told = new Promise((resolve) => { goOn = resolve; });
        console.log("waiting");
        await told;
        // The transaction of the first question stays open for 20 ms, with the rights of its beginning.
        await new Promise((resolve) => setTimeout(resolve, 100));
        return [first, await names(data)];
      } }),
      route("GET /go-on", { handle: () => { goOn(); return true; } }),
    ] });`,
  "routes/refund.ts": `import { route } from "@unpublished/sdk";
    export const refund = route("POST /refund", { roles: ["agent"], handle: () => true });`,
  "access/attributes.ts": `import { defineAttribute } from "@unpublished/sdk";
    export const teams = defineAttribute("teams", {
      from: "team", where: ({ record, principal }) => record.createdBy.eq(principal.member) });`,
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const all = ["ticket.create", "team.create", "team.read", "core.token.create"].map((right) => allow(right));
    export const agent = defineRole("agent", { grants: [...all, allow("ticket.read")] });
    export const guest = defineRole("guest", { grants: [...all, allow("ticket.read", {
      where: ({ record, principal }) => record.team.in(principal.teams) })] });`,
};

/** `send` asks the process where a person signs in, and `ask` the one that knows tokens alone. */
async function desk(t: TestContext) {
  const app = await started(t, known, inProduction, files);
  const port = await freePort();
  const other = run(t, app.folder, port, { ...app.variables, ...inProduction });
  await other.said("helpdesk is running\n");
  const ask = async (secret: string, method = "GET", path = tickets, { body, headers }: Sent = {}) => {
    const all = { Authorization: `Bearer ${secret}`, "Content-Type": "application/json", ...headers };
    const answer = await get(port, path, all, method, body === undefined ? "" : JSON.stringify(body));
    return { ...answer, json: answer.body === "" ? undefined : JSON.parse(answer.body) };
  };
  const prepared = await prepareApp(app.folder, { ...app.variables, ...inProduction });
  assert.ok(prepared.ok && prepared.value.database);
  const { database } = app;
  const opened = { app: prepared.value, database: prepared.value.database };
  const tokenKeys = new TokenKeyRing((isFirst) => tokenKeysOf(database, isFirst), assert.fail);
  await tokenKeys.start();
  const { runner } = partsOn(database, prepared.value, tablesFor(prepared.value, prepared.value.database.engine), {
    principalsOf: roleStore.principalsOf,
    report: () => {},
    tokens: makeTokenStore(database, tokenKeys),
  });
  const make = async (member: string, scope = "everything", workspaceId = app.workspace) => {
    const asker = { kind: "member", member } as const;
    const request = { workspaceId, asker, action: "core.token.create", input: { name: "shop", scope } } as const;
    const made = await runner.runAction({ ...request, cause: "command" });
    assert.ok(made.ok, JSON.stringify(made));
    return { id: String(made.output["id"]), secret: String(made.output["secret"]) };
  };
  const change = (what: (session: Session) => Promise<unknown>) => database.transaction(app.workspace, what);
  return { ...app, opened, other, otherPort: port, ask, make, change, runner };
}

test("S-061.4 a token works until it is stopped in another process, and the history names the member and the token", async (t) => {
  const { send, ask, make, workspace, database, output, other, otherPort } = await desk(t);
  const member = await joined(database, workspace, ana, "agent");
  const { id, secret } = await make(member);
  const opened = await ask(secret, "POST", tickets, { body: { name: "Door" } });
  assert.equal(opened.status, 201);
  const { json } = await ask(secret, "GET", `${tickets}/${opened.json.id}`);
  assert.deepEqual([json.name, json.createdBy], ["Door", member]);
  const history = await database.read(workspace, ({ build, rows }) =>
    rows(
      build
        .selectFrom("sys_commit")
        .select(["member", "parts"])
        .where("workspace_id", "=", workspace)
        .where("action", "=", "ticket.create"),
      { member: "id", parts: "json" },
    ),
  );
  assert.equal(history.length, 1);
  assert.equal(history[0]?.member, member);
  assert.ok(JSON.stringify(history[0]?.parts).includes(id), "the token is in the history");

  // (S) In the address it is no way in, and nothing writes it down.
  const inAddress = await get(otherPort, `${tickets}?token=${secret}&access_token=${secret}`);
  assert.deepEqual(codeOf({ ...inAddress, json: JSON.parse(inAddress.body) }), [401, "auth.required"]);

  const held = ask(secret, "GET", "/twice");
  await other.said("waiting\n");
  const stopped = await send("POST", "/api/v1/core/token/stop", { as: ana, body: { token: id } });
  assert.equal(stopped.status, 204, stopped.body);
  // (S) A request that has begun reads nothing more, also not through a plugin that may read it.
  assert.equal((await ask((await make(member)).secret, "GET", "/go-on")).json, true);
  assert.deepEqual((await held).json, [["Door"], "access.denied"]);
  assert.deepEqual(codeOf(await ask(secret)), [401, "auth.token_ended"]);
  for (const text of [output.stdout, output.stderr, other.output.stdout, other.output.stderr]) {
    assert.equal(text.includes(secret.slice(4, 24)), false);
  }
});

test("(S) RFC 39 rule 6: each reason has its code, and nothing is saved", async (t) => {
  const { ask, make, workspace, database, rows, change, other } = await desk(t);
  const anaId = await joined(database, workspace, ana, "agent");
  const tomId = await joined(database, workspace, tom, "agent");
  const create = (secret: string) => ask(secret, "POST", tickets, { body: { name: "Door" } });

  const reads = await make(anaId, "read");
  assert.equal((await ask(reads.secret)).status, 200);
  assert.deepEqual(codeOf(await create(reads.secret)), [403, "auth.missing_scope"]);
  assert.deepEqual(codeOf(await ask(reads.secret, "POST", "/refund")), [403, "auth.missing_scope"]);
  assert.equal((await ask((await make(anaId)).secret, "POST", "/refund")).json, true);

  const ended = await make(anaId);
  await change(({ build, run: write, workspaceId }) =>
    write(
      build
        .updateTable("sys_token")
        .set({ ends_at: stored("datetime", "2020-01-01T00:00:00Z") })
        .where("workspace_id", "=", workspaceId)
        .where("id", "=", ended.id),
    ),
  );
  assert.deepEqual(codeOf(await create(ended.secret)), [401, "auth.token_ended"]);

  const ofTom = await make(tomId);
  const held = ask(ofTom.secret, "GET", "/twice");
  await other.said("waiting\n");
  await change(({ build, run: write, workspaceId }) =>
    write(
      build
        .updateTable("sys_member")
        .set({ state: "inactive" })
        .where("workspace_id", "=", workspaceId)
        .where("id", "=", tomId),
    ),
  );
  assert.deepEqual(codeOf(await create(ofTom.secret)), [401, "auth.principal_inactive"]);
  assert.equal((await ask((await make(anaId)).secret, "GET", "/go-on")).json, true);
  assert.deepEqual((await held).json, [[], "access.denied"]);

  const { secret } = await make(anaId);
  assert.equal((await ask(secret)).status, 200);
  await change(({ build, run: write, workspaceId }) =>
    write(build.deleteFrom("sys_member_role").where("workspace_id", "=", workspaceId).where("member_id", "=", anaId)),
  );
  assert.deepEqual(codeOf(await create(secret)), [403, "access.denied"]);
  assert.deepEqual(codeOf(await ask(secret)), [403, "access.denied"]);

  const last = secret.at(-1) === "A" ? "Q" : "A";
  for (const wrong of ["geheim", ana, `${secret.slice(0, -1)}${last}`]) {
    assert.deepEqual(codeOf(await create(wrong)), [401, "auth.required"], wrong);
  }

  // One that counts, in a workspace beside this one.
  const birch = randomUUIDv7();
  const elsewhere = await make(await joined(database, birch, ana, "agent"), "everything", birch);
  assert.deepEqual(codeOf(await create(elsewhere.secret)), [404, "workspace.not_found"]);
  assert.deepEqual((await rows()).tickets, []);
});

test("(S) S-061.3 50 requests at once with one token: each is answered, with the tickets of their teams alone", async (t) => {
  const { send, ask, make, workspace, database } = await desk(t);
  const anaId = await joined(database, workspace, ana, "guest");
  await joined(database, workspace, tom, "guest");
  for (const [as, name] of [
    [ana, "Door"],
    [tom, "Window"],
  ] as const) {
    const { json: team } = await send("POST", "/api/v1/teams", { as, body: { name } });
    assert.equal((await send("POST", tickets, { as, body: { name, team: team.id } })).status, 201);
  }
  const { secret } = await make(anaId);
  const answers = await askedAtOnce(50, () => ask(secret));
  assert.deepEqual(
    answers.map(({ status, json }) => [status, json.records?.map(({ name }: { name: string }) => name)]),
    Array(50).fill([200, ["Door"]]),
  );
});

test("(S) tokens go on while the key is replaced, and after its end at once they stop, and nobody gets one that is dead", async (t) => {
  const { ask, make, runner, database, workspace, name, folder, variables } = await desk(t);
  const member = await joined(database, workspace, ana, "agent");
  const keys = await openTokenKeys({ ...setup, name });
  atEnd(t, keys.close);
  const old = await make(member);
  await keys.add("later");
  // The servers have read the keys before that. In the first minute, a new token has the old seal, which all of them know.
  const next = await make(member);
  for (const { secret } of [old, next]) {
    assert.equal((await ask(secret)).status, 200);
  }
  assert.equal(await keys.countTokens(), 2);

  await keys.add("now");
  const request = { workspaceId: workspace, asker: { kind: "member", member }, action: "core.token.create" } as const;
  const refused = await runner.runAction({ ...request, input: { name: "shop", scope: "read" }, cause: "command" });
  assert.equal(refused.ok || refused.code, "system.busy");
  assert.equal(await keys.countTokens(), 0);
  const saved = await database.read(workspace, ({ build, rows }) =>
    rows(build.selectFrom("sys_token").select("id").where("workspace_id", "=", workspace), { id: "id" }),
  );
  assert.equal(saved.length, 2, "nothing was saved");
  // A server that has read the keys after that.
  const port = await freePort();
  await run(t, folder, port, { ...variables, ...inProduction }).said("helpdesk is running\n");
  for (const { secret } of [old, next]) {
    const { status, body } = await get(port, tickets, { Authorization: `Bearer ${secret}` });
    assert.deepEqual(codeOf({ status, json: JSON.parse(body) }), [401, "auth.required"]);
  }
});

test("(S) somebody whom only openApp knows is nobody for an app that runs on the same database", async (t) => {
  const { opened, ask, change, workspace, folder, variables } = await desk(t);
  const { principalsOf } = roleStore;
  const own = await openApp(opened.app, { database: opened.database, principalsOf, report: () => {} });
  atEnd(t, () => own.close());
  const member = await own.addMember(workspace, { roles: ["agent", "owner"] });
  const address = new URL(tickets, opened.app.app.core.get<string>("publicUrl"));
  const by = { workspaceId: workspace, from: "192.0.2.1" };

  const set = t.mock.method(Headers.prototype, "set");
  const answer = await own.fetch(new Request(address), { ...by, member });
  const [, header = ""] = set.mock.calls.map((call) => call.arguments).find(([name]) => name === "authorization") ?? [];
  set.mock.restore();
  assert.equal(answer.status, 200);
  assert.match(header, /^Bearer [\w-]{43}$/u);

  const same = () => new Request(address, { headers: { authorization: header } });
  assert.deepEqual(codeOf(await ask(header.slice("Bearer ".length))), [401, "auth.required"]);
  const settings = Object.entries({ ...variables, ...inProduction }).filter(([, value]) => value !== undefined);
  await writeFile(join(folder, ".env"), envFile(Object.fromEntries(settings) as Record<string, string>));
  const inside = await createApp({ folder, log: { write: () => {} } });
  atEnd(t, () => inside.close());
  const there = await inside.fetch(same(), { address: by.from });
  assert.deepEqual([there.status, ((await there.json()) as { code: string }).code], [401, "auth.required"]);
  // Whoever has read it gets in where it was made, and there in no other company.
  assert.equal((await own.fetch(same(), by)).status, 200);
  assert.equal((await own.fetch(same(), { ...by, workspaceId: randomUUIDv7() })).status, 401);
  await assert.rejects(own.fetch(new Request(address), { ...by, member: randomUUIDv7() }), TypeError);
  // Only the kit for tests says that somebody has just signed in.
  const making = await own.fetch(
    new Request(new URL("/api/v1/core/token/create", address), {
      ...{ method: "POST", headers: { "Content-Type": "application/json" } },
      body: JSON.stringify({ name: "shop", scope: "read" }),
    }),
    { ...by, member },
  );
  assert.deepEqual([making.status, ((await making.json()) as { code: string }).code], [401, "auth.step_up_required"]);

  // Only the user comes from `openApp`. Whether that is still a member, the app asks its database each time.
  const inactive = ({ build, run: save }: Session) =>
    save(
      build
        .updateTable("sys_member")
        .set({ state: "inactive" })
        .where("workspace_id", "=", workspace)
        .where("id", "=", member),
    );
  await change(inactive);
  const after = await own.fetch(new Request(address), { ...by, member });
  assert.deepEqual([after.status, ((await after.json()) as { code: string }).code], [404, "workspace.not_found"]);
});

test("(S) a token counts by the clock of the database, whatever clock openApp was given", async (t) => {
  const { opened, make, change, database, workspace } = await desk(t);
  const member = await joined(database, workspace, ana, "agent");
  const [good, ended] = [await make(member), await make(member)];
  const anHourAgo = stored("datetime", new Date(Date.now() - 3_600_000).toISOString());
  await change(({ build, run: save }) =>
    save(
      build
        .updateTable("sys_token")
        .set({ ends_at: anHourAgo })
        .where("workspace_id", "=", workspace)
        .where("id", "=", ended.id),
    ),
  );
  let now = new Date();
  const { principalsOf } = roleStore;
  const own = await openApp(opened.app, {
    ...{ database: opened.database, principalsOf, report: () => {} },
    now: () => now,
  });
  atEnd(t, () => own.close());
  const address = new URL(tickets, opened.app.app.core.get<string>("publicUrl"));
  const answerTo = async (secret: string) => {
    const request = new Request(address, { headers: { authorization: `Bearer ${secret}` } });
    const answer = await own.fetch(request, { workspaceId: workspace, from: "192.0.2.1" });
    return [answer.status, ((await answer.json()) as { code?: string }).code];
  };
  for (const year of ["2020", "2090"]) {
    now = new Date(`${year}-01-05T09:00:00.000Z`);
    const answers = [await answerTo(good.secret), await answerTo(ended.secret)];
    assert.deepEqual(
      answers,
      [
        [200, undefined],
        [401, "auth.token_ended"],
      ],
      year,
    );
  }
});
