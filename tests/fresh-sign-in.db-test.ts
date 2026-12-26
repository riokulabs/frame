// Giving roles and making tokens in an app that runs, for whoever has just signed in (RFC 66 rules 1 to 5).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { openDirectory } from "@unpublished/database";
import { signedInBefore } from "./support/new-app.ts";
import { setup, startedDesk, visitor } from "./support/started-desk.ts";

const core = "/api/v1/core";
const password = "the password of Ana";
const stepUp = [401, "auth.step_up_required"];
const done = [200, undefined];

/** Ana has just signed up and is an owner. Tom is a member who never signs in. */
async function desk(t: TestContext) {
  const { url, shown, database, name } = await startedDesk(t);
  const link = await shown(/(http:\/\/localhost:\d+\/\.try\/\S+)/u);
  const ana = await visitor(url, link);
  await ana.ask("/.auth/sign-up", { address: "ana@example.com" });
  const code = await shown(/Your code: (\S+)/u);
  const { user } = (await ana.ask("/.auth/finish", { link: code, password })).json.data;
  const directory = await openDirectory({ ...setup, name });
  const [{ id: workspace } = assert.fail()] = await directory.list().finally(directory.close);
  const known = ["agent"];
  await addMember(database, workspace, { user, roles: ["owner", "agent"], known });
  const tom = await addMember(database, workspace, { roles: ["agent"], known });

  type Browser = typeof ana;
  /** What a request of the core gives: its status, its code and the rest. */
  const send = async (by: Browser, path: string, body: object, headers: Readonly<Record<string, string>> = {}) => {
    const { status, json } = await by.ask(core + path, body, { Origin: url, ...headers });
    return { heard: [status, json.code], json };
  };
  return {
    ...{ ana, tom, send },
    another: () => visitor(url, link),
    signIn: async (by: Browser, given = password) => {
      const { status, json } = await by.ask(
        "/.auth/sign-in",
        { address: "ana@example.com", password: given },
        { Origin: url },
      );
      return [status, json.code];
    },
    /** All that are there now, by the clock of the database. */
    signedInBefore: (seconds: number) => signedInBefore(name, seconds),
    /** How often each of them is there. */
    saved: () =>
      database.read(workspace, async ({ build, rows }) => {
        const tables = ["sys_commit", "sys_request_key", "sys_member_role", "sys_token"];
        const all = tables.map((table) =>
          rows(build.selectFrom(table).select("workspace_id").where("workspace_id", "=", workspace), {
            workspace_id: "id",
          }),
        );
        return (await Promise.all(all)).map(({ length }, index) => [tables[index], length]);
      }),
  };
}

test("(S) RFC 66 rules 1 to 4: for 10 minutes after signing in, somebody gives roles and makes tokens, and no program ever does", async (t) => {
  const { ana, tom, another, send, signedInBefore, saved } = await desk(t);
  const role = { member: tom, role: "owner" };
  // She has only chosen her password, which is a sign-in too.
  const { heard, json: token } = await send(ana, "/token/create", { name: "shop", scope: "everything" });
  assert.deepEqual(heard, [201, undefined]);
  await signedInBefore(590);
  assert.deepEqual((await send(ana, "/role/give", role)).heard, done);

  await signedInBefore(610);
  const before = await saved();
  for (const [path, body, headers] of [
    ["/role/give", role, {}],
    ["/token/create", { name: "till", scope: "read" }, {}],
    // Nobody can say it themselves.
    ["/role/give", { ...role, proven: true }, { Proven: "true" }],
  ] as const) {
    assert.deepEqual((await send(ana, path, body, headers)).heard, stepUp, path);
  }
  assert.deepEqual(await saved(), before);

  // Taking something back never waits, and first the program tries.
  const program = await another();
  const byToken = { Authorization: `Bearer ${token.secret}` };
  assert.deepEqual((await send(program, "/role/give", role, byToken)).heard, [403, "access.person_only"]);
  assert.deepEqual((await send(ana, "/role/take", role)).heard, done);
  assert.deepEqual((await send(ana, "/token/stop", { token: token.id })).heard, [204, undefined]);
});

test("(S) RFC 66 rules 2, 3 and 5: after signing in again, the same request works once, with the same key", async (t) => {
  const { ana, tom, another, send, signIn, signedInBefore, saved } = await desk(t);
  const give = () => send(ana, "/role/give", { member: tom, role: "owner" }, { "Idempotency-Key": '"once"' });
  const page = (await ana.ask(`${core}/members?limit=1`)).json;
  await signedInBefore(610);
  const before = await saved();
  assert.deepEqual((await give()).heard, stepUp);
  assert.deepEqual(await signIn(ana, "the password of Tom"), [401, "auth.failed"]);
  // A sign-in in another browser of hers says nothing about this one.
  assert.deepEqual(await signIn(await another()), done);
  assert.deepEqual((await give()).heard, stepUp);
  assert.deepEqual(await saved(), before);

  assert.deepEqual(await signIn(ana), done);
  const first = await give();
  assert.deepEqual(first.heard, done);
  const after = await saved();
  assert.notDeepEqual(after, before);
  await signedInBefore(610);
  assert.deepEqual((await give()).heard, stepUp, "also what has succeeded already");
  assert.deepEqual(await signIn(ana), done);
  assert.deepEqual(await give(), first);
  assert.deepEqual(await saved(), after);
  // The mark of a page from before two sign-ins.
  const next = await ana.ask(`${core}/members?limit=1&after=${encodeURIComponent(page.next)}`);
  assert.deepEqual([next.status, next.json.records.length], [200, 1]);
});
