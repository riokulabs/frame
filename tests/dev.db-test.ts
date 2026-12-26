// `dev` beside a database: when the schema files no longer fit the tables, it names the command that comes next, and goes on by
// itself once the tables are right (RFC 55 rules 13 and 21 to 26).
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { runIn } from "./support/guide.ts";
import { startedDesk, visitor } from "./support/started-desk.ts";

const main = "../node_modules/@unpublished/cli/dist/command.js";
const steps = ["resolve", "migrate plan", "migrate finish --name=first", "migrate expand"];
const byCommand = { prepare: steps.map((step) => `node ${main} ${step}`).join(" && "), start: [main, "dev"] };

test("S-090.2: a new field waits for its tables, and meanwhile the old app answers and saves", {
  timeout: 60_000,
}, async (t) => {
  const { app, url, shown } = await startedDesk(t, byCommand);
  const ana = await visitor(url, await shown(/(http:\/\/localhost:\d+\/\.try\/\S+)/u));
  await ana.ask("/.auth/sign-up", { address: "ana@example.com" });
  const link = await shown(/Your code: (\S+)/u);
  await ana.ask("/.auth/finish", { link, password: "the password of Ana" });
  const does = async (command: string) => {
    const { output, exitCode } = await runIn(app, `node ${main} ${command}`);
    assert.equal(exitCode, 0, output);
  };
  await does("member add --address=ana@example.com --roles=agent");
  const saves = async (more: object = {}) => {
    const mia = { name: "Mia", email: "mia@example.com", ...more };
    const { status, json } = await ana.ask("/api/v1/customers", mia, { Origin: url });
    return [status, json.code];
  };
  assert.deepEqual(await saves(), [201, undefined]);

  const path = join(app, "schema/customer.json");
  const customer = JSON.parse(await readFile(path, "utf8"));
  customer.fields.push({ id: "fld_cu_city", name: "city", type: "string", max: 100, personal: true });
  await writeFile(path, JSON.stringify(customer));
  // Each command writes a file, or brings the tables along. Nobody saves anything.
  for (const [code, command] of [
    ["error migration.missing", "migrate plan"],
    ["error migration.unfinished", "migrate finish"],
    ["waiting migration.not_applied", "migrate expand"],
  ] as const) {
    await shown(new RegExp(`(${code}\\n[\\s\\S]*fw-dev ${command}[\\s\\S]*The app answers as before)`, "u"));
    assert.deepEqual(await saves(), [201, undefined], code);
    await does(command === "migrate finish" ? `${command} --name=city` : command);
  }
  // The new app knows the field, and the sign-in from before is still good.
  let last = await saves({ city: "Ulm" }).catch(() => undefined);
  while (last?.[0] !== 201) {
    assert.ok(last === undefined || last[1] === "input.invalid", String(last));
    await pause(50);
    last = await saves({ city: "Ulm" }).catch(() => undefined);
  }
});
