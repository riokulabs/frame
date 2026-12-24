// Which index a list by a text reads (RFC 28 rules 8 and 21, RFC 27 rule 22).
import assert from "node:assert/strict";
import { test } from "node:test";
import { engine } from "../support/database.ts";
import { acme, idOf } from "./support/desk.ts";
import { counted } from "./support/paged.ts";
import { asker, deskFor, foldsOf } from "./support/texts.ts";

test(`${engine}: RFC 27 rule 22: the first page and a later one among 100,000 tickets read the index and sort nothing`, async (t) => {
  const own = await deskFor(t);
  const count = 100_000;
  await own.database.transaction(acme, async ({ build, run }) => {
    for (let from = 1; from <= count; from += 4000) {
      const rows = Array.from({ length: 4000 }, (_, index) => {
        const number = from + index;
        // Every twentieth one is empty.
        return { workspace_id: acme, id: idOf(number), subject: number % 20 === 0 ? null : `s${number % 9973}` };
      });
      const always = {
        version: 1,
        edit_version: 1,
        created_at: "2026-02-01 00:00:00",
        updated_at: "2026-02-01 00:00:00",
      };
      await run(build.insertInto("ticket").values(rows.map((row) => ({ ...row, ...always }))));
      await run(build.insertInto(foldsOf("ticket")).values(rows));
    }
  });
  await own.renewStatistics("ticket");
  await own.renewStatistics(foldsOf("ticket"));
  const plansOf = (question: object) =>
    counted(own.database, async (at, sent) => {
      await own.find(asker, question, { at });
      return Promise.all(sent.map((query) => own.planOf(acme, query)));
    });
  for (const sort of ["subject", "-subject"]) {
    const question = { select: ["code"], sort: [sort], limit: 20 };
    const { next: after } = await own.find(asker, { ...question, offset: 9000 });
    for (const asked of [question, { ...question, after }]) {
      const plans = await plansOf(asked);
      assert.equal(plans.length, 1, sort);
      assert.doesNotMatch(plans.join(), /Sort|Seq Scan|filesort| ALL /, `${sort}: ${plans.join()}`);
    }
  }
  // Without it, nothing would show that the servers ever say so.
  assert.match((await plansOf({ sort: ["-code"] })).join(), /Sort|filesort/);
});
