// Work at fixed times in a test of an app: each company has it at once, and `settle` makes its runs by the clock of the test.
import assert from "node:assert/strict";
import { test } from "node:test";
import { testApp } from "../../src/app/app.ts";
import { folderWith } from "../support/folder.ts";

const files = {
  "package.json": { type: "module" },
  "app.config.json": { app: "rentals", plugins: [] },
  "schema/rental.json": {
    ...{ format: 1, id: "col_rental", name: "rental", plural: "rentals", scope: "workspace" },
    fields: [{ id: "fld_name", name: "name", type: "string", required: true, personal: false }],
  },
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const both = [allow("rental.create"), allow("rental.read")];
    export const clerk = defineRole("clerk", { grants: [...both] });
    export const robot = defineRole("robot", { grants: [...both, allow("rental.sweep")] });`,
  "jobs/sweep.ts": `import { every } from "@unpublished/sdk";
    export const sweep = every("day at 08:00", "rental.sweep", { runsAs: "robot", writes: ["rental"],
      async run({ data, due }) {
        await data.rental.create({ name: "saw " + (await data.rental.count()) + " from " + due.first + " to " + due.last });
      } });
    export const later = every("monday at 08:00", "rental.fail", { runsAs: "robot",
      run({ due, job }) { throw new Error("try " + job.try + " for " + due.first + " to " + due.last); } });`,
};

test("(S) one run stands for three mornings, in each company with its own records only, and a second try has the same times", async () => {
  const app = await testApp(await folderWith(files));
  const [acme, birch] = [await app.workspace(), await app.workspace()];
  const clerks = [await acme.member({ roles: ["clerk"] }), await birch.member({ roles: ["clerk"] })] as const;
  await clerks[0].run("rental.create", { name: "Boat" });
  await clerks[0].run("rental.create", { name: "Car" });
  await clerks[1].run("rental.create", { name: "Bike" });
  // It is Monday, 5 January 2026, 09:00.
  assert.deepEqual(await app.settle(), []);
  assert.deepEqual(await app.settle({ after: "3 days" }), []);
  const swept = async (clerk: (typeof clerks)[number]) =>
    (await clerk.find({ from: "rental", sort: ["name"] })).records
      .map(({ name }) => String(name))
      .filter((name) => name.startsWith("saw"));
  const three = "from 2026-01-06T08:00:00.000Z to 2026-01-08T08:00:00.000Z";
  assert.deepEqual([await swept(clerks[0]), await swept(clerks[1])], [[`saw 2 ${three}`], [`saw 1 ${three}`]]);
  assert.deepEqual(await app.settle(), []);

  const monday = "for 2026-01-12T08:00:00.000Z to 2026-01-12T08:00:00.000Z";
  const said = async (after: "4 days" | "1 hour") =>
    (await app.settle({ after })).map(({ job, state, tries, error }) => [job, state, tries, (error as Error).message]);
  const waits = (count: number) => Array(2).fill(["rental.fail", "waiting", count, `try ${count} ${monday}`]);
  assert.deepEqual(await said("4 days"), waits(1));
  assert.deepEqual(await said("1 hour"), waits(2));
});
