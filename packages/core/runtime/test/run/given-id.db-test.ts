// A record is made with an ID that was chosen, through the whole path of a request (RFC 14 rule 13, RFC 24 rules 26 to 31).
// `actions` may not open a database, so this stands where all of it comes together.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActionAnswer } from "@unpublished/actions";
import { appWith, engine, uuid } from "./support/notes-app.ts";

const note = { id: uuid("1"), code: "first" };
const codeOf = (answer: ActionAnswer) => ("code" in answer ? answer.code : "ok");

const [ana, tom, birch] = [uuid("a1"), uuid("b2"), uuid("bb")];

test(`${engine}: a new record that is sent twice with its ID is saved once, also with a hook that trims it`, async (t) => {
  let runs = 0;
  const trim = {
    owner: "app",
    hook: {
      ...{ id: "app.trim", on: "note.create", at: "before" },
      run: (_: unknown, { input }: { input: { code: string } }) => {
        runs += 1;
        return { input: { ...input, code: input.code.trim() } };
      },
    },
  };
  const { run, saved, reports } = await appWith(t, {}, { hooks: [trim] });
  const send = () => run("note.create", { member: ana, input: { ...note, code: " first " } });
  const answer = { ok: true, output: { id: note.id, version: 1 }, hidden: false };
  assert.deepEqual(await send(), { ...answer, repeated: false });
  const before = await saved();
  assert.deepEqual([before.notes.map(({ id, code }) => ({ id, code })), before.commits.length], [[note], 1]);
  assert.deepEqual(await send(), { ...answer, repeated: true });
  assert.deepEqual([await saved(), runs, reports], [before, 2, []]);
});

test(`${engine}: (S) an ID that is taken gives one answer, whoever has it and whatever it is of`, async (t) => {
  let isMaker = false;
  const { run, saved } = await appWith(t, {}, { isMaker: (member) => isMaker && member === ana });
  const send = (member: string, action: string, id: string, code: string) =>
    run(action, { member, input: { id, code } });
  assert.equal(codeOf(await send(ana, "note.create", uuid("1"), "own")), "ok");
  assert.equal(codeOf(await send(tom, "note.create", uuid("2"), "of tom")), "ok");
  assert.equal(codeOf(await send(tom, "task.create", uuid("3"), "task")), "ok");
  const before = await saved();
  isMaker = true; // Ana can read none of them any more, also not her own.
  const answers = [
    await send(ana, "note.create", uuid("1"), "own"),
    await send(ana, "note.create", uuid("2"), "new"),
    await send(ana, "note.create", uuid("3"), "new"),
  ];
  const texts = {
    message: "This ID is taken. Give another one, or none.",
    fix: "Choose another value for each field in `fields`.",
  };
  const taken = { ok: false, code: "data.conflict", ...texts, fields: ["id"] };
  assert.deepEqual(answers, [taken, taken, taken]);
  assert.deepEqual(await saved(), before);
});

test(`${engine}: (S) two workspaces can use the same ID, and neither hears of the other`, async (t) => {
  const { run, saved } = await appWith(t, {});
  for (const workspace of [undefined, birch]) {
    const answer = await run("note.create", { member: ana, input: note, ...(workspace && { workspace }) });
    assert.deepEqual(answer, { ok: true, output: { id: note.id, version: 1 }, hidden: false, repeated: false });
    assert.equal((await saved(workspace)).notes.length, 1);
  }
});
