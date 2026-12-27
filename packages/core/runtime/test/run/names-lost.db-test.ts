// The names of statements in a whole app on PostgreSQL. MariaDB has none.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { ana, askedAtOnce, started } from "../support/app-with-rest.ts";
import { engine } from "../support/watched-server.ts";

const files = {
  "features/raise.ts": `import { allow, defineRole, job, route, string } from "@unpublished/sdk";
    export const clerk = defineRole("clerk", { grants: [allow("ticket.create"), allow("ticket.raise")] });
    export const call = job("ticket.call", { run() {} });
    export const raise = route("POST /raise", {
      action: "ticket.raise", writes: ["ticket"], body: { name: string({ required: true }) },
      async handle({ body: { name }, data, later }) {
        await data.ticket.create({ name });
        later(call, {}, { after: "1 hour" });
      },
    });`,
};
/** What the server does each time that a ticket is written, on the connection of that action. */
const atEachTicket = (work: string) =>
  `CREATE OR REPLACE FUNCTION at_ticket() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${work}; RETURN NULL; END $$`;

const inPostgres = engine === "postgres";

test(`${engine}: (S) if names are lost in the middle of ten actions, each is saved once, and the log says it once`, async (t) => {
  const { send, sendRaw, database, workspace, output } = await started(t, undefined, {}, files);
  await addMember(database, workspace, { user: ana, roles: ["clerk"], known: ["clerk"] });
  if (inPostgres) {
    await sendRaw("CREATE TABLE kept (statement text NOT NULL)");
    await sendRaw(atEachTicket("INSERT INTO kept SELECT statement FROM pg_prepared_statements"));
    await sendRaw("CREATE TRIGGER at_ticket AFTER INSERT ON ticket FOR EACH STATEMENT EXECUTE FUNCTION at_ticket()");
  }
  const raiseTen = async (mark: string) => {
    const answers = await askedAtOnce(10, (index) =>
      send("POST", "/raise", { as: ana, body: { name: `${mark}${index}` } }),
    );
    assert.deepEqual(new Set(answers.map(({ status }) => status)), new Set([204]), output.stderr);
  };
  // A connection has the statement that ends an action only after its first one, so the second ten show it.
  await raiseTen("a");
  await raiseTen("b");
  if (inPostgres) {
    const kept = (await sendRaw("SELECT DISTINCT statement FROM kept")).map(({ statement }) => String(statement));
    assert.ok(kept.some((statement) => statement.includes("sys_commit")));
    // The ID of a company or of a person is a value, and never a part of the text that stays on the server.
    assert.deepEqual(
      kept.filter((statement) => /[0-9a-f]{8}-[0-9a-f]{4}-/i.test(statement)),
      [],
    );
  }
  assert.doesNotMatch(output.stderr, /names_off/);

  if (inPostgres) {
    await sendRaw(atEachTicket("DEALLOCATE ALL"));
  }
  await raiseTen("c");
  await raiseTen("d");
  const tickets = await sendRaw("SELECT name FROM ticket ORDER BY name");
  const names = ["a", "b", "c", "d"].flatMap((mark) => Array.from({ length: 10 }, (_, index) => `${mark}${index}`));
  assert.deepEqual(
    tickets.map(({ name }) => name),
    names,
  );
  for (const table of ["sys_commit WHERE action = 'ticket.raise'", "sys_job WHERE name = 'ticket.call'"]) {
    assert.equal((await sendRaw(`SELECT id FROM ${table}`)).length, 40, table);
  }
  assert.equal(output.stderr.match(/database\.names_off/g)?.length ?? 0, inPostgres ? 1 : 0, output.stderr);
});
