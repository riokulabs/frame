// `each` asks for fewer records if 200 are too many with all that they bring along. An action keeps each error of `data`, also one
// that is caught, so it must not hear of that.
import assert from "node:assert/strict";
import { test } from "node:test";
import { appWith, engine } from "./support/notes-app.ts";

test(`${engine}: an action that goes through more than fits into one answer is saved`, async (t) => {
  const codes: unknown[] = [];
  const { run, saved, reports } = await appWith(t, {
    "note.fill": async ({ data }) => {
      for (const code of ["a", "b", "c"]) {
        await data.note.create({ code });
      }
    },
    "note.walk": async ({ data }) => {
      // By their limits, 200 notes and 50 stays of each are 10,200 records.
      const stays = { "stay.room": { limit: 50 } };
      for await (const { code } of data.note.each({ sort: ["code"], include: stays })) {
        codes.push(code);
      }
      await data.note.create({ code: "walked" });
    },
  });
  for (const name of ["note.fill", "note.walk"]) {
    const answer = await run(name);
    assert.equal(answer.ok, true, JSON.stringify([answer, reports]));
  }
  assert.deepEqual(codes, ["a", "b", "c"]);
  assert.deepEqual(
    (await saved()).notes.map(({ code }) => code),
    ["a", "b", "c", "walked"],
  );
});
