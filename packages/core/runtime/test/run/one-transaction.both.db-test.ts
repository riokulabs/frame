// A request that reads asks the database in one transaction, and its rights are those of that transaction.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { DatabaseError } from "@unpublished/database";
import { databaseForRequest } from "../../src/run/request-database.ts";
import { ana, known, started } from "../support/app-with-rest.ts";
import { production } from "../support/example-app.ts";

const agent = { user: ana, roles: ["agent"], known: ["agent"] };

test("(S) roles are looked up once in a transaction, and again in each new one: after a conflict, an action or a second", async (t) => {
  const { database, workspace } = await started(t);
  await addMember(database, workspace, agent);
  const change = (state: "active" | "inactive") =>
    database.transaction(workspace, ({ build, run }) =>
      run(build.updateTable("sys_member").set({ state }).where("workspace_id", "=", workspace)),
    );
  const own = databaseForRequest(database);
  const asker = (await own.memberOf(ana, workspace)) ?? assert.fail("no member");
  const bearers = own.bearersOf(asker);
  const mayAsk = async () => (await own.database.read(workspace, bearers)).length > 0;

  await change("inactive");
  let tries = 0;
  const conflict = new DatabaseError("database.conflict", "Two at once.", { code: "40001" });
  const seen: boolean[] = [];
  await own.database.read(workspace, async (session) => {
    seen.push((await bearers(session)).length > 0);
    tries += 1;
    if (tries === 1) {
      throw conflict;
    }
  });
  assert.deepEqual([seen.length, seen.at(-1)], [2, false]);

  await change("active");
  await own.renew();
  assert.equal(await mayAsk(), true);
  await change("inactive");
  const now = performance.now();
  const clock = t.mock.method(performance, "now", () => now + 1000);
  const stillMay = await mayAsk();
  clock.mock.restore(); // The connections need the real one to close.
  await own.end();
  await database.close(); // Its transaction has to be over before the test database is removed.
  assert.equal(stillMay, false);
});

/** For a trial: which place in our code, or in a package, makes each promise. */
const counting = `import { createHook } from "node:async_hooks";
  let made = new Map();
  createHook({ init(_, type) {
    if (type !== "PROMISE") return;
    const before = Error.stackTraceLimit;
    Error.stackTraceLimit = 14;
    const lines = (new Error().stack ?? "").split("\\n").slice(2).filter((line) => !line.includes("async_hooks"));
    Error.stackTraceLimit = before;
    const at = lines.findIndex((line) => line.includes("/") && !line.includes("node:"));
    const place = (line) => (line ?? "nobody").trim().replace(/^at /, "").replace(/file:.*?\\/(packages|node_modules)\\//, "").replace(/\\/dist\\//, "/");
    const how = at > 0 ? " via " + place(lines[at - 1]) : "";
    const name = place(lines[at]) + how;
    made.set(name, (made.get(name) ?? 0) + 1);
  } }).enable();
  process.on("count", () => { const all = [...made]; made = new Map(); const often = all.filter(([, count]) => count >= 50); const rest = all.reduce((sum, [, count]) => sum + (count < 50 ? count : 0), 0); console.log("counted " + JSON.stringify([...often, ["all others", rest]]) + " end"); });
  ${known}`;
const openRoute = {
  "routes/open.ts": `import { route } from "@unpublished/sdk";
    export const open = route("GET /open", { from: "anyone", limit: "100000 per minute", handle: () => ["open"] });`,
};
type Places = readonly (readonly [string, number])[];

test("for a trial: the places that make the promises of a request", async (t) => {
  const app = await started(t, counting, { APP__CORE__ENVIRONMENT: "production", ...production }, openRoute);
  await addMember(app.database, app.workspace, agent);
  let counts = 0;
  const madeSoFar = async (): Promise<Places> => {
    counts += 1;
    app.tell("count");
    const all = () => [...app.output.stdout.matchAll(/^counted (.*) end$/gm)];
    await app.said(new RegExp(`(?:^counted .* end$[^]*){${counts}}`, "m"));
    return JSON.parse(all()[counts - 1]?.[1] ?? "");
  };
  const headers = { Host: "desk.example.com" };
  const made = await app.send("POST", "/api/v1/tickets", { headers, as: ana, body: { name: "One" } });
  let version = 1;
  const asks = {
    open: () => app.send("GET", "/open", { headers }),
    list: () => app.send("GET", "/api/v1/tickets", { headers, as: ana }),
    create: () => app.send("POST", "/api/v1/tickets", { headers, as: ana, body: { name: "Other" } }),
    change: async () => {
      const path = `/api/v1/tickets/${made.json?.id}`;
      const answer = await app.send("PATCH", path, {
        headers: { ...headers, "If-Match": `"${version}"` },
        as: ana,
        body: { name: `Name ${version}` },
      });
      version = answer.json?.version ?? version;
      return answer;
    },
  };
  const found: string[] = [];
  for (const [name, ask] of Object.entries(asks)) {
    const often = async () => {
      const seen = new Set<unknown>();
      for (let time = 0; time < 100; time += 1) {
        seen.add((await ask()).status);
      }
      return [...seen].join();
    };
    await often();
    await madeSoFar();
    const status = await often();
    const places = await madeSoFar();
    const all = places.reduce((sum, [, count]) => sum + count, 0);
    found.push(`PLACES ${name} status ${status} all ${all / 100}`);
    for (const [place, count] of places.toSorted(([, a], [, b]) => b - a)) {
      if (count >= 50) {
        found.push(`PLACES ${name} ${count / 100} ${place}`);
      }
    }
  }
  assert.fail(`\n${found.join("\n")}\n`);
});
