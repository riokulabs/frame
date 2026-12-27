// A test asks for records as an edge does (RFC 33 rule 16, S-053.1).
import assert from "node:assert/strict";
import { test } from "node:test";
import { DataError, roleStore } from "@unpublished/data";
import { openApp, prepareApp } from "@unpublished/runtime";
import { ana, joined, started, tom } from "../support/app-with-rest.ts";
import { atEnd } from "../support/at-end.ts";
import { setup } from "../support/watched-server.ts";

const byName = { sort: ["name"] };
const nobody = "019b0000-0000-7000-8000-000000000404";

test("RFC 33 rule 16: find answers like REST, field by field, with the roles that the database has", async (t) => {
  const { send, workspace: workspaceId, database, folder, variables, name } = await started(t);
  const members = {
    [ana]: await joined(database, workspaceId, ana, "agent"),
    [tom]: await joined(database, workspaceId, tom, "guest"),
  };
  for (const [as, title] of [
    [ana, "Door"],
    [ana, "Lamp"],
    [tom, "Phone"],
  ] as const) {
    assert.equal((await send("POST", "/api/v1/tickets", { as, body: { name: title } })).status, 201);
  }
  const prepared = await prepareApp(folder, variables);
  assert.ok(prepared.ok, JSON.stringify(prepared));
  const app = await openApp(prepared.value, {
    ...{ database: { ...setup, name }, principalsOf: roleStore.principalsOf, report: () => {} },
  });
  atEnd(t, () => app.close());
  const find = (member: string, question: object) =>
    app.find({ workspaceId, asker: { kind: "member", member }, question: { from: "ticket", ...question } });

  for (const [user, names] of [
    [ana, ["Door", "Lamp", "Phone"]],
    // Reads only their own.
    [tom, ["Phone"]],
  ] as const) {
    const page = await find(members[user] ?? "", byName);
    assert.deepEqual([page.records.map((one) => one["name"]), page.more], [names, false]);
    assert.deepEqual(page, (await send("POST", "/api/v1/tickets/.query", { as: user, body: byName })).json);
  }

  const wrong = { where: { field: "nmae", op: "eq", value: "Door" } };
  const { json } = await send("POST", "/api/v1/tickets/.query", { as: ana, body: wrong });
  assert.equal(json.code, "input.invalid");
  await assert.rejects(find(members[ana] ?? "", wrong), (error) => {
    assert.ok(error instanceof DataError);
    assert.deepEqual([error.code, error.message, error.fields], [json.code, json.title, json.fields]);
    return true;
  });

  // (S) Whoever asks cannot say what they may do.
  const roles = [{ kind: "member", member: nobody, roles: ["agent"] }];
  const chosen = { bearers: roles, principals: roles, roles: ["agent"] };
  const request = { workspaceId, asker: { kind: "member", member: nobody }, question: { from: "ticket" } } as const;
  await assert.rejects(app.find({ ...request, ...chosen }), { code: "access.denied" });
  await assert.rejects(find(members[tom] ?? "", chosen), { code: "input.invalid" });

  // As in the code of the app, all of them come. Over REST, there is a page.
  for (let count = 3; count < 30; count += 1) {
    await send("POST", "/api/v1/tickets", { as: ana, body: { name: "More" } });
  }
  const counted = ({ records, more }: { readonly records: readonly unknown[]; readonly more: boolean }) => [
    records.length,
    more,
  ];
  assert.deepEqual(counted(await find(members[ana] ?? "", {})), [30, false]);
  assert.deepEqual(counted((await send("POST", "/api/v1/tickets/.query", { as: ana, body: {} })).json), [25, true]);

  await app.close();
  await assert.rejects(app.find(request), /This app is closed/);
});
