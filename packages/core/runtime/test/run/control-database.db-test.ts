// An app with many companies has two databases open: one with the records, and the control database with the list of
// companies, the keys for tokens and the accounts. No request can reach such an app yet, so its parts are asked here.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { addMember, createWorkspace, knownCallers } from "@unpublished/control-plane";
import { roleStore } from "@unpublished/data";
import { accountsOf, expand, makeTestDatabase, openDirectory } from "@unpublished/database";
import { scheduleTimes } from "@unpublished/jobs";
import { partsOn, tablesFor } from "../../src/open/open.ts";
import { type PreparedApp, prepareApp } from "../../src/prepare/prepare.ts";
import { signingInOf } from "../../src/run/accounts.ts";
import { countRequests } from "../../src/run/in-progress.ts";
import { attemptsToOpen, type OpenedDatabase } from "../../src/run/open.ts";
import { asStranger } from "../../src/run/queues.ts";
import { inRequest } from "../../src/run/request-context.ts";
import { atEnd } from "../support/at-end.ts";
import { development, variablesFor } from "../support/started-app.ts";
import { first, server, setup, watched } from "../support/watched-server.ts";
import { appOf, chosen, hashOf } from "./support/people-app.ts";

const key = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
const keys = { markKeys: [], accountKeys: { tries: key, known: key } };
const roles = {
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    export const agent = defineRole("agent", { grants: [allow("ticket.create"), allow("core.token.create")] });`,
};
const users = ["ana@example.com", "ben@example.com", "kim@example.com", "lee@example.com", "tom@example.com"];
const password = "a long password";

async function emptyDatabase(t: TestContext): Promise<string> {
  const { name, remove } = await makeTestDatabase({ ...setup, name: first });
  atEnd(t, remove);
  return name;
}

/** Five people can sign in. */
async function openedFor(t: TestContext, connections: number, more: Readonly<Record<string, string>>) {
  const records = await emptyDatabase(t);
  const way = await watched(t, server);
  const settings = {
    ...{ ...development, ...variablesFor(records, way.port), ...more },
    APP__CORE__DATABASE_CONNECTIONS: String(connections),
  };
  const prepared = await prepareApp(await appOf(chosen, "", roles), settings);
  assert.ok(prepared.ok && prepared.value.database, JSON.stringify(prepared));
  const { database, history } = prepared.value;
  const controlName = database.controlName;
  const list = controlName === undefined ? {} : { controlName };
  const outcome = await expand({ database: { ...setup, name: records }, ...list, history });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const attempts = attemptsToOpen(database, history, keys);
  const opened = await attempts.attempt();
  assert.ok(opened.ok, JSON.stringify(opened));
  atEnd(t, () => attempts.giveUp());
  const { open } = opened;
  await accountsOf(open.control).transaction(async (rows) => {
    for (const address of users) {
      await rows.setPassword(await rows.addUser(address), hashOf(password));
    }
  });
  return { ...way, app: prepared.value, open };
}

/** With one company in the list, and one member with a role. */
async function openedWithMany(t: TestContext, connections: number) {
  const name = await emptyDatabase(t);
  const many = { APP__CORE__WORKSPACES: "many", APP__CORE__CONTROL_DATABASE_NAME: name };
  const { app, open, ...way } = await openedFor(t, connections, many);
  const directory = await openDirectory({ ...setup, name, max: 1 });
  const made = await createWorkspace(directory, open.database, "acme", scheduleTimes).finally(directory.close);
  assert.ok(made.ok, JSON.stringify(made));
  const company = made.workspace.id;
  const member = await addMember(open.database, company, { roles: ["agent"], known: ["agent"] });
  return { ...way, name, open, ...askingIn(t, app, open, { company, member }) };
}

/** What a request does, for one member of one company. */
function askingIn(
  t: TestContext,
  app: PreparedApp,
  open: OpenedDatabase,
  { company, member }: { readonly company: string; readonly member: string },
) {
  assert.ok(app.database);
  const { runner } = partsOn(open.database, app, tablesFor(app, app.database.engine), {
    ...{ principalsOf: roleStore.principalsOf, report: () => {}, tokens: open.tokens },
  });
  const entrance = { known: knownCallers(), counts: countRequests(1000) };
  const signingIn = signingInOf(app, open, entrance, () => {});
  assert.ok(signingIn);
  atEnd(t, signingIn.end);
  const { accounts } = signingIn;
  const run = async (action: string, input: object) => {
    const asker = { kind: "member", member } as const;
    const answer = await runner.runAction({ workspaceId: company, asker, action, input, cause: "command" });
    return answer.ok ? { code: "done", output: answer.output } : { code: answer.code, output: {} };
  };
  return {
    signIn: (address = users[0] ?? "") => accounts.signIn(address, password, { sender: address }),
    async whoAsks(cookie: string) {
      let found: Awaited<ReturnType<typeof accounts.whoAsks>>;
      const ask = async () => {
        found = await accounts.whoAsks(cookie, []);
      };
      const request = { number: "1", signal: new AbortController().signal, onLeft: () => {} };
      await inRequest(
        request,
        () => {},
        () => asStranger(ask),
      );
      return found;
    },
    newToken: () => run("core.token.create", { name: "shop", scope: "everything" }),
    change: () => run("ticket.create", { name: "Door" }),
  };
}
/** How each of them ended. A code that is `undefined`: it went well. */
const codesOf = (answers: readonly { readonly code?: string | undefined }[]) => [
  ...new Set(answers.map(({ code }) => code)),
];

test("(S) nobody waits for one of the two databases while they hold a connection to the other", {
  timeout: 60_000,
}, async (t) => {
  const { open, holdAt, signIn, newToken, change } = await openedWithMany(t, 1);
  // The new token waits for its key, and leaves the only connection to the records to others.
  const asked = holdAt("sys_token_key");
  const waiting = newToken();
  const letGo = await asked;
  assert.equal((await change()).code, "done");
  letGo();
  const { code, output } = await waiting;
  assert.equal(code, "done");

  const secret = String((output as { readonly secret: string }).secret);
  const signIns = users.map((address) => signIn(address).then(({ ok }) => ({ code: ok ? "done" : "refused" })));
  const others = users.flatMap(() => [
    newToken(),
    change(),
    open.tokens.whoAsks(secret).then((answer) => ({ code: "code" in answer ? answer.code : "done" })),
  ]);
  assert.deepEqual(codesOf(await Promise.all([...signIns, ...others])), ["done"]);
});
