// Jobs in a test of an app: with whose rights, in which order, and what is kept of an error.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "@unpublished/database";
import { openWorld } from "../../src/app/app.ts";
import { folderWith } from "../support/folder.ts";

const files = {
  "package.json": { type: "module" },
  "app.config.json": { app: "rentals", plugins: [] },
  "schema/rental.json": {
    ...{ format: 1, id: "col_rental", name: "rental", plural: "rentals", scope: "workspace" },
    fields: [{ id: "fld_name", name: "name", type: "string", required: true, personal: false }],
  },
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const both = [allow("rental.create"), allow("rental.report")];
    export const clerk = defineRole("clerk", { grants: [...both, allow("rental.read")] });
    export const partner = defineRole("partner", {
      grants: [...both, allow("rental.read", { where: ({ record }) => record.name.eq("Boat") })] });`,
  "jobs/count.ts": `import { job } from "@unpublished/sdk";
    export const count = job("rental.count", {
      async run({ data, now, log }) { log.info("counting", { name: "Boat" as never, count: 1 }); throw new Error("sees " + (await data.rental.count()) + " at " + now); } });
    export const first = job("rental.first", { run({ later }) { later(count, {}); } });`,
  "actions/report.ts": `import { defineAction } from "@unpublished/sdk";
    import { first } from "../jobs/count.ts";
    export const report = defineAction("rental.report", { summary: "Counts later", input: {}, output: {}, risk: "low",
      async run(ctx) { ctx.later(first, {}); return {}; } });`,
};

/** Two companies, the second one first, and what `settle` says of their jobs. */
async function report(folder: string) {
  const world = await openWorld(folder);
  try {
    const [acme, birch] = [await world.workspace(), await world.workspace()];
    for (const [company, names] of [
      [birch, ["Boat"]],
      [acme, ["Boat", "Car", "Bike"]],
    ] as const) {
      const [partner, clerk] = [
        await company.member({ roles: ["partner"] }),
        await company.member({ roles: ["clerk"] }),
      ];
      for (const name of names) {
        await clerk.run("rental.create", { name });
      }
      await partner.run("rental.report", {});
      await clerk.run("rental.report", {});
    }
    const told = await world.settle({ after: "1 minute" });
    const database = await openDatabase(world.database);
    const kept = await database
      .read(acme.id, ({ build, rows }) =>
        rows(
          build
            .selectFrom("sys_job")
            .select(["id", "state", "at", "first_due", "input", "try", "code"])
            .where("workspace_id", "=", acme.id)
            .orderBy("id"),
          {
            ...{ id: "id", state: "text", at: "datetime", first_due: "datetime", input: "json" },
            ...{ try: "integer", code: "text" },
          },
        ),
      )
      .finally(() => database.close());
    return { told, kept, logged: world.logged, acme: acme.id, birch: birch.id };
  } finally {
    await world.close();
  }
}

test("(S) S-055.3: each job sees only its own company, with the rights of whoever caused it, also if another job started it, and two runs are the same", async () => {
  const folder = await folderWith(files);
  const { told, kept, logged, acme, birch } = await report(folder);
  const about = { job: "rental.count", state: "waiting", tries: 1, code: "job.failed" } as const;
  assert.deepEqual(
    told.map(({ id: _, error, ...one }) => ({ ...one, error: error instanceof Error && error.message })),
    [
      { ...about, workspace: acme, error: "sees 1 at 2026-01-05T09:01:00.000Z" },
      { ...about, workspace: acme, error: "sees 3 at 2026-01-05T09:01:00.000Z" },
      { ...about, workspace: birch, error: "sees 1 at 2026-01-05T09:01:00.000Z" },
      { ...about, workspace: birch, error: "sees 1 at 2026-01-05T09:01:00.000Z" },
    ],
  );
  // The table has the code, and nothing of the text. The next try is due after 5 seconds, by the clock of the test.
  const row = {
    state: "later",
    at: "2026-01-05T09:01:05.000Z",
    first_due: "2026-01-05T09:01:00.000Z", // When the first job started it.
    input: {},
    try: 1,
  };
  assert.deepEqual(
    kept.map((one) => ({ ...one })),
    told.slice(0, 2).map(({ id }) => ({ id, ...row, code: "job.failed" })),
  );
  // As in production: the name is no word of the app, so it is not there.
  assert.deepEqual(
    logged,
    told.map(() => ({ level: "info", text: "counting", values: { count: 1 }, leftOut: 1 })),
  );
  const again = await report(folder);
  assert.deepEqual([again.told, again.kept], [told, kept]);
});
