// One grant for several rights: it means what a grant for each of them would mean.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Access } from "@unpublished/access";
import { allow, defineRole, type GrantRule } from "@unpublished/contracts";
import type { Field, Model } from "@unpublished/schema";
import { ana, check, modelWith, problemsOf, text } from "./support/desk.ts";

const titled: GrantRule = { where: ({ record }) => record.title.eq("a") };
const fields = { fields: ["title", "team"] };
const roleWith = (...grants: ReturnType<typeof allow>[]) => ({ "a.ts agent": defineRole("agent", { grants }) });

const rights = ["ticket.read", "ticket.update", "ticket.delete", "ticket.create", "task.read", "ticket.close"];
/** The app of these tests, with other fields for its tasks. */
function modelWithTask(change: (fields: readonly Field[]) => readonly Field[]): Model {
  const model = modelWith();
  const collections = model.collections.map((one) =>
    one.name === "task" ? { ...one, fields: change(one.fields) } : one,
  );
  return { ...model, collections };
}
/** Everything that somebody can ask about the role, and the warnings without the place. */
function answersOf(role: ReturnType<typeof roleWith>, model = modelWith()) {
  const outcome = check(role, { model });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const { access, warnings }: { access: Access; warnings: readonly { code: string; message: string }[] } = outcome;
  return {
    rules: rights.map((right) => access.ruleOf([ana("agent")], right)),
    warnings: warnings.map(({ code, message }) => [code, message]),
  };
}

test("(S) a list gives the same rule for each right as one grant for each, and a right that it does not name stays closed", () => {
  // So the check warns: a task shows a ticket that the role may not read. And it may fill in a team and a lead, and read neither.
  const model = modelWithTask((all) =>
    all.map((one) => (one.name === "ticket" ? { ...one, required: true } : one) as Field),
  );
  const short = answersOf(
    roleWith(
      allow(["ticket.read", "ticket.update"], { ...titled, ...fields }),
      allow(["ticket.delete"], titled),
      allow(["ticket.create", "task.read"]),
    ),
    model,
  );
  const long = answersOf(
    roleWith(
      allow("ticket.read", { ...titled, ...fields }),
      allow("ticket.update", { ...titled, ...fields }),
      allow("ticket.delete", titled),
      allow("ticket.create"),
      allow("task.read"),
    ),
    model,
  );
  assert.deepEqual(short, long);
  assert.deepEqual(
    short.warnings.map(([code]) => code),
    ["access.cannot_link", "access.cannot_link", "access.wide_child"],
  );
  // Written out, so that a fault in both forms is seen as well.
  const isA = { field: { owner: "app", id: "fld_title" }, op: "eq", form: "text", value: "a" };
  const covered = new Set(["app.fld_title", "app.fld_team"]);
  assert.deepEqual(
    short.rules.map(({ never, sides }) => [never, sides]),
    [
      [false, [{ parts: [{ before: isA, fields: covered }] }]],
      [false, [{ parts: [{ before: isA, after: isA, fields: covered }] }]],
      [false, [{ parts: [{ before: isA, fields: new Set() }] }]],
      ...short.rules.slice(3, 5).map(({ sides }) => [false, sides]),
      [true, [{ parts: [] }]],
    ],
  );
});

test("(S) each right of a list gets the condition on the records of its own collection", () => {
  // A field of the same name as that of a ticket, and still another one.
  const model = modelWithTask((all) => [...all, { ...text("title"), id: "fld_task_title" }]);
  const { rules } = answersOf(roleWith(allow(["ticket.read", "task.read"], titled)), model);
  const [ticket, , , , task] = rules.map(({ sides }) => sides[0]?.parts.map(({ before }) => before));
  const isA = (id: string) => [{ field: { owner: "app", id }, op: "eq", form: "text", value: "a" }];
  assert.deepEqual([ticket, task], [isA("fld_title"), isA("fld_task_title")]);
});

test("(S) what does not count for every right of a list is refused, each mistake once, all in one run", () => {
  const isOpen: GrantRule = { where: ({ record }) => record.state.eq("open") };
  const both: GrantRule = { where: ({ record }) => (record.id.isSet() && record.id.isSet()) as never };
  const role = roleWith(
    allow(["ticket.read", "ticket.delete"], { fields: ["title"] }),
    allow(["ticket.update", "ticket.read"], { check: ({ record }) => record.title.isSet() }),
    allow(["task.read", "ticket.read"], isOpen),
    allow([]),
    allow(["ticket.read", "ticket.close", "ticket.read"]),
    allow(["ticket.read", "ticket.reopen", "ticket.delete"]),
    allow(["ticket.read", "ticket.delete", "task.read"], both),
    allow(["ticket.read", "ticket.update", "ticket.create"], { fields: ["titel"] }),
  );
  const told = problemsOf(check(role)).map(({ where, message, fix }) => [
    where.join().replace("access/a.ts: agent: ", ""),
    message,
    /Or give .*/u.exec(fix)?.[0] ?? "",
  ]);
  const start = "No collection and no action gives the right";
  assert.deepEqual(
    told.map(([at, message, apart]) => [
      at,
      message?.replace(/(has && in its text|cannot stand here\.).*/u, "$1"),
      apart,
    ]),
    [
      [
        "grants[0].fields",
        'A grant for ticket.delete cannot have "fields".',
        'Or give "ticket.delete" a grant of its own.',
      ],
      ["grants[1].check", 'A grant for ticket.read cannot have "check".', 'Or give "ticket.read" a grant of its own.'],
      ["grants[2].where.field", '"state" cannot stand here.', 'Or give "ticket.read" a grant of its own.'],
      ["grants[3].right", "This list names no right.", ""],
      ["grants[4].right[2]", '"ticket.read" stands in this list already.', ""],
      ["grants[5].right[1]", `${start} "ticket.reopen".`, ""],
      ["grants[6].where", "This function has && in its text", ""],
      ["grants[7].fields[0]", 'ticket has no field "titel".', ""],
    ],
  );
});
