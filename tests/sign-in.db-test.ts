// Who gets into the help desk of tests/support/first-start with the provider of accounts that an app really uses, Better
// Auth (S-033.4, RFC 45). Only what the page itself does not show: tests/first-start.db-test.ts follows that.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, writeFile } from "node:fs/promises";
import { type AddressInfo, createServer } from "node:net";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { makeTestDatabase, openDatabase, openDirectory } from "@unpublished/database";
import { placeForApp, runIn } from "./support/guide.ts";

const given = process.env["TEST_DATABASE"];
assert.ok(given, "TEST_DATABASE is missing. Run these tests with: node --run test:db");
const { password, ...server } = JSON.parse(given);
const setup = { ...server, tls: false, password: { reveal: () => password } };

/** The app of the page with its tables, as a process of its own. `mail` waits for the next text in its window. */
async function helpDesk(t: TestContext) {
  const app = await placeForApp(t, "help-desk");
  for (const folder of ["fixtures/guide-data", "support/first-start"]) {
    await cp(join(import.meta.dirname, folder), app, { recursive: true });
  }
  const first = server.engine === "postgres" ? "postgres" : "mysql";
  const { name, remove } = await makeTestDatabase({ ...setup, name: first }, []);
  t.after(remove);
  const free = createServer().listen(0, "127.0.0.1");
  await once(free, "listening");
  const { port } = free.address() as AddressInfo;
  await once(free.close(), "close");
  const address = Object.entries({ ENGINE: server.engine, HOST: server.host, PORT: server.port, USER: server.user });
  const lines = [...address, ["NAME", name], ["PASSWORD", "env:DB_PASSWORD"], ["TLS", false]];
  const settings = lines.map(([key, value]) => `APP__CORE__DATABASE_${key}=${value}\n`).join("");
  const core = `APP__CORE__ENVIRONMENT=development\nAPP__CORE__SIGN_UP=true\nAPP__CORE__PORT=${port}\n`;
  await writeFile(join(app, ".env"), `${core}${settings}DB_PASSWORD=${password}\n`);
  const made = await runIn(app, "node lock.ts && node plan.ts && node finish.ts first && node expand.ts");
  assert.equal(made.exitCode, 0, made.output);

  const child = spawn(process.execPath, ["run.ts"], { cwd: app, timeout: 60_000 });
  t.after(() => child.kill());
  let window = "";
  child.stderr.setEncoding("utf8").on("data", (text: string) => {
    window += text;
  });
  const shown = async (what: RegExp): Promise<string> => {
    for (;;) {
      const found = what.exec(window)?.[1];
      if (found !== undefined) {
        return found;
      }
      assert.equal(child.exitCode, null, window);
      await once(child.stderr, "data", { signal: AbortSignal.timeout(20_000) });
    }
  };
  const database = await openDatabase({ ...setup, name });
  t.after(() => database.close());
  return { url: `http://localhost:${port}`, shown, database, name };
}

/** Somebody at this computer, with cookies of their own. `Origin` is sent only where a test names one. */
async function visitor(url: string, link: string) {
  const cookies = new Map<string, string>();
  async function ask(path: string, body?: object, headers: Readonly<Record<string, string>> = {}) {
    const answer = await fetch(new URL(path, url), {
      headers: {
        Cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
        ...(body && { "Content-Type": "application/json" }),
        ...headers,
      },
      ...(body && { method: "POST", body: JSON.stringify(body) }),
      redirect: "manual",
    });
    for (const one of answer.headers.getSetCookie()) {
      const [, name = "", value = ""] = /^([^=]+)=([^;]*)/u.exec(one) ?? [];
      cookies.set(name, value);
    }
    const text = await answer.text();
    return { status: answer.status, text, json: text.startsWith("{") ? JSON.parse(text) : {} };
  }
  await ask(link);
  return { ask, cookies };
}
const refusal = ({ status, json }: { readonly status: number; readonly json: { readonly code?: string } }) => [
  status,
  json.code,
];

test("(S) S-033.4: a ticket has its author, and nobody signed out, with a wrong password or from another website adds one", async (t) => {
  const { url, shown, database, name } = await helpDesk(t);
  const link = await shown(/(http:\/\/localhost:\d+\/\.try\/\S+)/u);
  const own = { Origin: url };
  const ben = await visitor(url, link);
  await ben.ask("/.auth/sign-up", { address: "ben@example.com" });
  const code = await shown(/Your code: (\S+)/u);
  const { data } = (await ben.ask("/.auth/finish", { link: code, password: "the password of Ben" })).json;
  const directory = await openDirectory({ ...setup, name });
  const [{ id: workspace } = assert.fail()] = await directory.list().finally(directory.close);
  const member = await addMember(database, workspace, { user: data.user, roles: ["agent"], known: ["agent"] });
  const { json: mia } = await ben.ask("/api/v1/customers", { name: "Mia", email: "mia@example.com" }, own);
  const ticket = { subject: "The door does not close", requester: mia.id };
  const { json: opened } = await ben.ask("/api/v1/tickets", ticket, own);
  const { json: read } = await ben.ask(`/api/v1/tickets/${opened.id}`);
  assert.deepEqual([read.subject, read.createdBy], ["The door does not close", member]);

  // With the cookies of Ben, but no `Origin`. And from the page of somebody else, which in development is a stranger's
  // request (RFC 31 rule 17), so it does not even hear why.
  assert.deepEqual(refusal(await ben.ask("/api/v1/tickets", ticket)), [403, "auth.cross_site"]);
  const foreign = await ben.ask("/api/v1/tickets", ticket, { Origin: "https://evil.example.com" });
  assert.deepEqual([foreign.status, foreign.text], [200, "ready"]);

  // Whoever has the link and nothing else, and what a wrong password gives them.
  const other = await visitor(url, link);
  const signedOut = [401, "auth.required"];
  assert.deepEqual(refusal(await other.ask("/api/v1/tickets")), signedOut);
  const wrong = { address: "ben@example.com", password: "the password of Tom" };
  assert.deepEqual(refusal(await other.ask("/.auth/sign-in", wrong)), [401, "auth.failed"]);
  assert.deepEqual(refusal(await other.ask("/api/v1/tickets", ticket, own)), signedOut);
  const right = { ...wrong, password: "the password of Ben" };
  assert.equal((await other.ask("/.auth/sign-in", right)).status, 200);

  const { json: list } = await other.ask("/api/v1/tickets");
  assert.deepEqual(list.records, [read]);
});
