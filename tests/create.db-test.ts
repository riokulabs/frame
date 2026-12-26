// Somebody without an app makes one, and does only what `create` prints, until a first record is saved (RFC 26 rules 42 to
// 46). Then what comes later: another start, and another field. Somebody who clones the app is in cloned-app.db-test.ts.
// Two steps need the network, and are done in its place.
import assert from "node:assert/strict";
import { globSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { runIn } from "./support/guide.ts";
import { engine, rightsOfApp, ticketsForTests } from "./support/new-app.ts";
import { created } from "./support/newcomer.ts";
import { visitor } from "./support/started-desk.ts";

/** A route that takes its price from another file of the app. */
const twoFiles = {
  "services/pricing.ts": `import { service } from "@riokulabs/frame";
export const pricing = service("pricing", () => ({ hour: () => "90.00" }));
`,
  "routes/price.ts": `import { route } from "@riokulabs/frame";
import { pricing } from "../services/pricing.ts";
export const price = route("GET /price", {
  from: "anyone", limit: "60 per minute", handle: ({ use }) => ({ hour: use(pricing).hour() }),
});
`,
};

test("RFC 26 rule 44: the printed commands alone lead to a running app and a first saved record", async (t) => {
  const { newcomer, commands, output } = await created(t);
  const outputs: string[] = [];
  for (const command of commands) {
    outputs.push(await newcomer.does(command));
    if (command.startsWith("docker ")) {
      const none = { postgres: /^f\|f\|f\|f$/mu, mariadb: /^GRANT USAGE ON \*\.\* TO `app`@`%`[^\n]*\n$/u }[engine];
      assert.match(await rightsOfApp("helpdesk_dev"), none, "the account of the app has no right of its own");
    }
  }
  const { id } = JSON.parse(outputs.at(-3) ?? "");
  assert.match(id, /^[0-9a-f-]{36}$/u, outputs.join("\n"));
  assert.match(outputs.at(-2) ?? "", /Now they also have: "owner"/u);
  assert.match(await newcomer.does(commands.at(-2) ?? ""), /Nothing has changed/u);

  // The next one who signs up may work with tickets too, and is no owner.
  const { running = assert.fail() } = newcomer;
  const url = `http://localhost:${newcomer.port}`;
  const ben = await visitor(url, await running.shown(/(http:\/\/localhost:\d+\/\.try\/\S+)/u));
  await ben.ask("/.auth/sign-up", { address: "ben@example.com" });
  const link = await running.shown(/ben@example\.com[\s\S]*?Your code: (\S+)/u);
  assert.equal((await ben.ask("/.auth/finish", { link, password: "the password of Ben" })).status, 200);
  const ofBen = await ben.ask("/api/v1/tickets", { subject: "The light is out" }, { Origin: url });
  assert.equal(ofBen.status, 201);
  assert.equal((await ben.ask("/api/v1/core/members")).status, 403);
  // Nobody can install a package by a name of this repository, or a stranger could take that name.
  const written = globSync("**/*.{json,ts,yaml,md}", {
    cwd: newcomer.app,
    exclude: ["node_modules"],
    withFileTypes: true,
  });
  const texts = await Promise.all(
    written.filter((one) => one.isFile()).map((one) => readFile(join(one.parentPath, one.name), "utf8")),
  );
  assert.doesNotMatch([output, ...outputs, ...texts].join("\n"), /unpublished/u);

  // The last printed command has run the test of the example, with the account for tests. It notices a mistake.
  assert.match(outputs.at(-1) ?? "", /^ℹ pass 1$/mu);
  assert.match(
    await ticketsForTests(newcomer.app),
    /permission denied for table ticket|SELECT command denied to user 'tests'/u,
  );
  const report = join(newcomer.app, "actions/report.ts");
  const right = await readFile(report, "utf8");
  await writeFile(report, right.replace('priority: "high"', 'priority: "normal"'));
  const broken = await runIn(newcomer.app, "npm test");
  assert.notEqual(broken.exitCode, 0);
  assert.match(broken.output, /✖ a ticket that cannot wait has a high priority/u);
  await writeFile(report, right);
  assert.match(await newcomer.inApp("npm test"), /^ℹ pass 1$/mu);

  for (const [path, text] of Object.entries(twoFiles)) {
    await mkdir(join(newcomer.app, dirname(path)), { recursive: true });
    await writeFile(join(newcomer.app, path), text);
  }
  // The names of the example and of the test are right for TypeScript too, and so is the import of a file of the app.
  await newcomer.inApp("npx --no tsc");

  const ready = async () => {
    const answer = await fetch(`http://localhost:${newcomer.port}/.ready`);
    return answer.status;
  };
  assert.equal(await ready(), 200);

  // It is stopped and started again.
  await newcomer.running?.stop();
  const start = commands.find((command) => command.endsWith(" start")) ?? "";
  await newcomer.inApp(start);
  assert.equal(await ready(), 200);
  await newcomer.running?.stop();

  // A field is added.
  const path = join(newcomer.app, "schema/ticket.json");
  const ticket = JSON.parse(await readFile(path, "utf8"));
  ticket.fields.push({ id: "fld_ticket_note", name: "note", type: "text", personal: true });
  await writeFile(path, JSON.stringify(ticket));
  const call = start.replace(/ start$/u, "");
  for (const step of ["migrate plan", "migrate finish --name=note", "migrate expand", "start"]) {
    await newcomer.inApp(`${call} ${step}`);
  }
  const cookies = "--silent --cookie .env.cookies --cookie-jar .env.cookies";
  for (const line of ["LINK=", `APP="\${LINK%%/.try/*}"`, `curl ${cookies} "$LINK"`]) {
    await newcomer.inApp(line);
  }
  assert.deepEqual(JSON.parse(await newcomer.inApp(`curl ${cookies} "$APP/price"`)), { hour: "90.00" });
  const { records } = JSON.parse(await newcomer.inApp(`curl ${cookies} "$APP/api/v1/tickets"`));
  assert.deepEqual(
    records
      .map((record: Record<string, unknown>) => [record["id"], record["subject"], record["priority"], record["note"]])
      .toSorted(), // An ID begins with its moment.
    [
      [id, "The door does not close", "normal", null],
      [ofBen.json.id, "The light is out", "normal", null],
    ],
  );
  await newcomer.running?.stop();
});
