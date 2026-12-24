// RFC 24 rules 18 to 22 on a server: a state moves only by its transition, and says what may change until then.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Seen } from "@unpublished/contracts";
import type { Collection } from "@unpublished/schema";
import { DataError } from "../../src/save/save.ts";
import { engine } from "../support/database.ts";
import { asked, changingDesk, code, conflict, needed, refusedWith, ticket } from "./support/changing.ts";
import { type Acting, acme, idOf, member, model } from "./support/desk.ts";

const claim = idOf(2);
const event = idOf(3);
const by = (action: string, role = "claims-clerk"): Acting => ({
  ...{ bearers: [member(role)], head: { action }, part: { name: action, asked: true } },
});

/** One claim, in the states that a test wants. */
async function claimDesk(t: TestContext, first: object = {}) {
  const desk = await changingDesk(t);
  const { act, database, everything } = desk;
  await act(by("claim.create"), ({ create }) => create({ id: claim, title: "a", ...first }, "claim"));
  const move = (action: string, values: object = {}, seen?: Seen, role?: string) =>
    act(by(`claim.${action}`, role), (begun) => begun.move("claim", claim, action, { ...values }, seen));
  const change = (values: object, version = 1, role?: string) =>
    act(by("claim.update", role), ({ data }) => data("claim").update(claim, { ...values }, { version }));
  const set = (values: object) =>
    database.transaction(acme, ({ build, run }) =>
      run(build.updateTable("claim").set(values).where("workspace_id", "=", acme).where("id", "=", claim)),
    );
  const row = async () => {
    const { claim: rows = [] } = (await everything()) as unknown as Record<string, Record<string, unknown>[]>;
    const { status, review, reason, version, edit_version } = rows[0] ?? assert.fail("There is no claim.");
    return { status, review, reason, version, edit_version };
  };
  /** Refused, and every row is as before. */
  const refuses = async (work: () => Promise<unknown>, expected: (error: unknown) => boolean, why?: string) => {
    const before = await everything();
    await assert.rejects(work(), expected, why);
    assert.deepEqual(await everything(), before, why);
  };
  return { ...desk, move, change, set, row, refuses };
}
/** The code, and all that the caller hears of it. */
const told =
  (name: string, message: string, fields: string[] = []) =>
  (error: unknown) => {
    assert.ok(error instanceof DataError, String(error));
    assert.deepEqual([error.code, error.message, error.fields], [name, message, fields]);
    return true;
  };
const locked = told("data.locked", "This record of claim is locked by its state.");
const unknown = told("migration.unknown_state", "This record of claim is in a state that only a newer release knows.");

test(`${engine}: a transition moves the state, saves what it needs and stands in the history`, async (t) => {
  const { move, row, everything } = await claimDesk(t);
  assert.deepEqual(await move("approve", { reason: "good" }, { version: 1 }), { version: 2 });
  assert.deepEqual(await row(), {
    ...{ status: "st_ok", review: "st_new", reason: "good", version: 2, edit_version: 2 },
  });
  const entries = ((await everything()).changes ?? []).filter(
    ({ record, version }) => record === claim && version === 2,
  );
  assert.deepEqual(
    entries.map(({ kind, values }) => ({ kind, values })),
    [{ kind: "update", values: { "app.fld_reason": [null, "good"], "app.fld_status": ["st_new", "st_ok"] } }],
  );
});

test(`${engine}: S-049.1 a transition needs the version of now`, async (t) => {
  const { move, change, refuses } = await claimDesk(t);
  await change({ title: "b" });
  await refuses(() => move("shut"), needed);
  await refuses(() => move("shut", {}, { version: 1 }), conflict(2, ["title"]));
  assert.deepEqual(await move("shut", {}, { version: 2 }), { version: 3 });
});

test(`${engine}: rule 18: a locked record changes only by a transition of that state out of it`, async (t) => {
  const { move, change, row, refuses } = await claimDesk(t);
  await move("shut", {}, { version: 1 });
  await refuses(() => change({ title: "b" }, 2), locked);
  await refuses(() => change({ title: "a" }, 2), locked, "the same value");
  await refuses(() => change({ title: "b" }, 1), locked, "it comes before the version");
  await refuses(() => move("check", {}, { version: 2 }), locked, "of another field");
  await refuses(() => move("explain", { reason: "x" }, { version: 2 }), locked, "not out of the state");
  assert.deepEqual(await move("reopen", {}, { version: 2 }), { version: 3 });
  assert.deepEqual(await change({ title: "b" }, 3), { version: 4 });
  assert.equal((await row()).status, "st_new");
});

test(`${engine}: (S) rule 21: from a wrong state, only whoever may read the state hears which one it is`, async (t) => {
  const { move, refuses } = await claimDesk(t);
  await move("shut", {}, { version: 1 });
  const only = "This is possible only in the state fresh";
  const seen = told("state.not_allowed", `${only} or approved. It is in the state shut.`);
  await refuses(() => move("shut", {}, { version: 2 }), seen);
  const hidden = told("state.not_allowed", `${only} or approved.`);
  await refuses(() => move("shut", {}, { version: 2 }, "claims-blind"), hidden);
  await refuses(() => move("shut", {}, { version: 1 }), conflict(2, ["status"]), "the version comes first");
  // What it needs is asked only after the state.
  await refuses(() => move("approve", {}, { version: 2 }, "claims-blind"), told("state.not_allowed", `${only}.`));
});

test(`${engine}: rule 22: what a transition needs has a value afterwards, and nothing else can be given`, async (t) => {
  const { move, change, set, refuses } = await claimDesk(t);
  const missing = refusedWith("input.invalid", undefined, ["reason"]);
  await refuses(() => move("approve", {}, { version: 1 }), missing);
  await refuses(() => move("approve", { reason: null }, { version: 1 }), missing);
  await refuses(() => move("approve", { reason: "" }, { version: 1 }), missing);
  for (const other of ["title", "status", "nothing"]) {
    const extra = refusedWith("input.invalid", undefined, [other]);
    await refuses(() => move("approve", { reason: "x", [other]: "st_ok" }, { version: 1 }), extra, other);
  }
  // The record has the value already.
  await change({ reason: "good" });
  assert.deepEqual(await move("approve", {}, { version: 2 }), { version: 3 });
  await set({ status: "st_new" });
  await refuses(() => move("approve", { reason: null }, { version: 3 }), missing);
});

test(`${engine}: (S) the right to a transition is tested before it and after it, with its restriction`, async (t) => {
  const { move, change, refuses } = await claimDesk(t, { team: "blue" });
  const denied = refusedWith("access.denied");
  await refuses(() => move("approve", { reason: "good" }, { version: 1 }, "claims-reader"), denied);
  await refuses(() => move("approve", { reason: "bad" }, { version: 1 }, "claims-of-blue"), denied, "after");
  await change({ team: "red" });
  await refuses(() => move("approve", { reason: "good" }, { version: 2 }, "claims-of-blue"), denied, "before");
  await change({ team: "blue", title: "disputed" }, 2);
  const restricted = refusedWith("access.restricted");
  await refuses(() => move("approve", { reason: "good" }, { version: 3 }, "claims-of-blue"), restricted);
  await change({ title: "a" }, 3);
  assert.deepEqual(await move("approve", { reason: "good" }, { version: 4 }, "claims-of-blue"), { version: 5 });
});

test(`${engine}: (S) S-027.2: in a state that nobody here knows, a record can be read and nothing else`, async (t) => {
  const { act, move, change, set, refuses } = await claimDesk(t);
  for (const field of ["status", "review"]) {
    await set({ status: "st_shut", review: "st_shut", [field]: "st_newer" });
    const read = await act(by("claim.update"), ({ data }) => data("claim").get(claim, { select: ["title"] }));
    assert.equal(read?.title, "a", field);
    await refuses(() => change({ title: "b" }), unknown, field);
    // Whoever may not read the state hears no more, and no less.
    await refuses(() => change({ title: "b" }, 1, "claims-blind"), unknown, field);
    for (const action of ["reopen", "check"]) {
      await refuses(() => move(action, {}, { version: 1 }), unknown, `${field} ${action}`);
    }
  }
});

test(`${engine}: rule 20: code gives no state and no number a value`, async (t) => {
  const { act, refuses } = await claimDesk(t);
  const undeclared = refusedWith("action.undeclared");
  const given: [name: string, work: () => Promise<unknown>][] = [
    ["a state", () => act(code("claims-clerk"), ({ data }) => data("claim").update(claim, { status: "st_ok" }))],
    ["a new one", () => act(code("claims-clerk"), ({ create }) => create({ title: "b", status: "st_ok" }, "claim"))],
    ["a number", () => act(code("writer"), ({ create }) => create({ number: 1 }, "invoice"))],
  ];
  for (const [name, work] of given) {
    await refuses(work, undeclared, name);
  }
});

test(`${engine}: S-016 rule 19: an entry that is only added is never changed, by whomever`, async (t) => {
  const { act, refuses } = await claimDesk(t);
  const adding = (values: object, role: string) =>
    act(
      { bearers: [member(role)], part: { name: "event.create", asked: true }, head: { action: "event.create" } },
      ({ create }) => create({ id: event, ...values }, "event"),
    );
  await refuses(() => adding({ label: "a" }, "editor"), refusedWith("access.denied"));
  await refuses(() => adding({ count: "7" }, "writer"), refusedWith("input.invalid", undefined, ["count"]));
  await adding({ label: "a" }, "writer");
  const fixed = refusedWith("data.append_only");
  const change = (values: { label: string }) =>
    act(code(), ({ data }) => data("event").update(event, values, { version: 1 }));
  await refuses(() => change({ label: "b" }), fixed);
  await refuses(() => change({ label: "a" }), fixed);
  const moving = () => act(code(), ({ move }) => move("event", event, "close", {}, { version: 1 }));
  await refuses(moving, fixed);
});

test(`${engine}: S-027.2 a field that became required later stops only whoever empties it`, async (t) => {
  const isTitle = ({ name }: { name: string }) => name === "title";
  const optional = (one: Collection): Collection => ({
    ...one,
    fields: one.fields.map((field) =>
      isTitle(field) && field.type === "string" ? { ...field, required: false } : field,
    ),
  });
  const older = {
    ...model,
    collections: model.collections.map((one) => (one.name === "ticket" ? optional(one) : one)),
  };
  const { change, set, row } = await changingDesk(t, {}, older);
  await set({ title: null });
  const { version } = await change({ priority: "low" }, { version: 1 }, asked());
  assert.deepEqual([version, (await row()).title, (await row()).id], [2, null, ticket]);
  await assert.rejects(change({ title: null }, { version: 2 }), refusedWith("input.invalid", undefined, ["title"]));
});

test(`${engine}: RFC 24 rule 43: a transition with an event names it, about the record that it moved`, async (t) => {
  const { move, everything } = await claimDesk(t);
  await move("announce", {}, { version: 1 });
  const events = ((await everything()).sys_outbox ?? []).map((row) => (row as { events: unknown }).events);
  const announced = { event: "claim.announced", record: claim, version: 2, part: 0 };
  assert.deepEqual(
    events.toSorted((a, b) => JSON.stringify(a).length - JSON.stringify(b).length),
    [[], [], [announced]],
  );
});
