// Whoever signed up in a new app gets in with one command (RFC 26 rule 1, RFC 38 rules 25 and 27). Only the program that a person
// types, and the requests of a browser.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runIn } from "./support/guide.ts";
import { setup, startedDesk, visitor } from "./support/started-desk.ts";

const main = "../node_modules/@unpublished/cli/dist/command.js";
const steps = ["resolve", "migrate plan", "migrate finish --name=first", "migrate expand"];
const byCommand = { prepare: steps.map((step) => `node ${main} ${step}`).join(" && "), start: [main, "start"] };

test("RFC 38 rule 25: member add --address lets in the person who signed up, with the same sign-in as before", async (t) => {
  const { app, url, shown } = await startedDesk(t, byCommand);
  const ana = await visitor(url, await shown(/(http:\/\/localhost:\d+\/\.try\/\S+)/u));
  const add = () => runIn(app, `node ${main} member add --address=ANA@example.com --roles=agent`);

  await ana.ask("/.auth/sign-up", { address: "ana@example.com" });
  const link = await shown(/Your code: (\S+)/u);
  assert.match((await add()).output, /^error cli\.invalid_value\n/u, "she has only asked");
  await ana.ask("/.auth/finish", { link, password: "the password of Ana" });

  const own = { Origin: url };
  const before = await ana.ask("/api/v1/customers", { name: "Mia", email: "mia@example.com" }, own);
  assert.deepEqual([before.status, before.json.code], [404, "workspace.not_found"]);
  const { output, exitCode } = await add();
  assert.equal(exitCode, 0, output);
  const [, member = assert.fail(output)] = /^member:(\S+)\n$/u.exec(output) ?? [];
  const { json: mia } = await ana.ask("/api/v1/customers", { name: "Mia", email: "mia@example.com" }, own);
  const { status, json } = await ana.ask(`/api/v1/customers/${mia.id}`);
  assert.deepEqual([status, json.name, json.createdBy], [200, "Mia", member]);

  // Now she becomes the owner. Her next request may do what an owner may, with the sign-in from before.
  const members = "/api/v1/core/members";
  assert.equal((await ana.ask(members)).status, 403);
  // The host comes from another place than the word "development", so this counts as production.
  const onServer = `APP__CORE__DATABASE_HOST=${setup.host} APP__CORE__DATABASE_TLS=false`;
  const owner = await runIn(app, `${onServer} node ${main} member add --address=ana@example.com --roles=owner`);
  assert.equal(owner.exitCode, 0, owner.output);
  assert.equal((await ana.ask(members)).status, 200);
  // And with the password that she had.
  const again = await ana.ask("/.auth/sign-in", { address: "ana@example.com", password: "the password of Ana" }, own);
  assert.equal(again.status, 200);
  assert.equal((await ana.ask(members)).status, 200);
});
