// Code that makes a record with an ID that somebody has, through the whole path of a request (RFC 24 rules 28 and 31).
// `actions` may not open a database, so this stands where all of it comes together.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActionAnswer } from "@unpublished/actions";
import { appWith, type Code, engine, uuid } from "./support/notes-app.ts";

const note = { id: uuid("1"), code: "first" };
const codeOf = (answer: ActionAnswer) => ("code" in answer ? answer.code : "ok");
/** Goes on whatever happens, and makes another note. */
const careless: Code = async ({ data }, id) => {
  await data("note")
    .create(note)
    .catch(() => {});
  await data("note").create({ id, code: "other" });
};

test(`${engine}: code that makes the same record again is refused, and nothing else of it is saved`, async (t) => {
  const { run, saved } = await appWith(t, { "note.careless": careless });
  assert.equal(codeOf(await run("note.careless")), "ok");
  const before = await saved();
  assert.equal(before.notes.length, 2);
  assert.equal(codeOf(await run("note.careless")), "data.conflict");
  assert.deepEqual(await saved(), before);
});

// It takes 2 seconds, because the database waits as long as that.
test(`${engine}: while another action is still saving the ID, the answer is system.busy`, async (t) => {
  const [isMade, isOver] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const { run, saved } = await appWith(t, {
    "note.careless": careless,
    "note.slow": async ({ data }) => {
      await data("note").create(note);
      isMade.resolve();
      await isOver.promise;
    },
  });
  const slow = run("note.slow");
  await Promise.race([isMade.promise, slow]);
  assert.equal(codeOf(await run("note.careless").finally(isOver.resolve)), "system.busy");
  assert.equal(codeOf(await slow), "ok");
  assert.deepEqual(
    (await saved()).notes.map(({ code }) => code),
    ["first"],
  );
});
