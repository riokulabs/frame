// What the code of work at fixed times gets, as the compiler sees it. When a line below `@ts-expect-error` begins to compile, the
// type check fails.
import assert from "node:assert/strict";
import { test } from "node:test";
import { every, job } from "@unpublished/contracts";

test("the compiler knows for which times a run stands, and that it has a role and no input", () => {
  const remind = job("invoice.remind", { run() {} });
  const found = every(["day at 08:00", "monday at 12:00"], "invoice.findLate", {
    runsAs: "reminders",
    zone: "Europe/Berlin",
    tries: 3,
    run({ due, later, workspace, ...others }) {
      const texts: string[] = [due.first, due.last, workspace];
      later(remind, {});
      // @ts-expect-error: it starts by itself.
      later(found, {});
      // @ts-expect-error: nobody gives it an input.
      others.input;
      // @ts-expect-error: it only reads.
      others.emit("invoice.found", {});
      return texts;
    },
  });
  assert.deepEqual(
    [found.name, found.kind, found.times],
    ["invoice.findLate", "job", ["day at 08:00", "monday at 12:00"]],
  );
  // @ts-expect-error: no person starts it, so it needs a role.
  every("day at 08:00", "invoice.findLate", { run() {} });
  // @ts-expect-error: it has no input.
  every("day at 08:00", "invoice.findLate", { runsAs: "reminders", input: {}, run() {} });
});
