import assert from "node:assert/strict";
import { existsSync, rmSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { appWith, example } from "../support/example-app.ts";

test("S-022.1 the folder of an app without plugins gives the catalog of its schema", async () => {
  const prepared = await prepareApp(await appWith(example), {}, { outside: false });
  assert.ok(prepared.ok, JSON.stringify(prepared));
  const { actions, app, warnings } = prepared.value;
  assert.deepEqual(
    actions.catalog.map(({ name }) => name),
    [
      ...["core.member.update", "core.role.give", "core.role.take"],
      ...["core.token.create", "core.token.replace", "core.token.stop"],
      ...["customer.create", "customer.delete", "customer.restore", "customer.update"],
      "message.create", // Append-only.
      ...["team.create", "team.delete", "team.restore", "team.update"],
      ...["ticket.close", "ticket.create", "ticket.delete", "ticket.reopen"],
      ...["ticket.restore", "ticket.update", "ticket.wait"],
    ],
  );
  assert.deepEqual([app.config.app, app.plugins], ["helpdesk", []]);
  assert.deepEqual(
    warnings.map(({ code, where }) => [code, ...where.map((at) => (typeof at === "string" ? at : at.file))]),
    [
      ["schema.personal_not_set", "schema/message.json"],
      ["access.unused_action", "schema/ticket.json"],
    ],
  );
});

test("RFC 20 rule 5: all steps see the same configuration, because it is read only once", async (t) => {
  const app = await appWith(example);
  const config = join(app, "app.config.json");
  const { ino } = statSync(config);
  const opened = await open(config);
  await opened.close();
  const handles: typeof opened = Object.getPrototypeOf(opened);
  const { stat } = handles;
  t.mock.method(handles, "stat", async function (this: typeof opened) {
    const status = await stat.call(this);
    if (status.ino === ino) {
      rmSync(config, { force: true }); // It is open already. Whoever opens it again finds nothing.
    }
    return status;
  });
  const prepared = await prepareApp(app, {}, { outside: false });
  assert.ok(prepared.ok, JSON.stringify(prepared));
  assert.equal(existsSync(config), false);
});
