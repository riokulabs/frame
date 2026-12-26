// What the leak test says of an app without a leak (S-024.2, RFC 33 rules 25 and 41 to 46).
import assert from "node:assert/strict";
import { test } from "node:test";
import { databasesOfTheKit } from "../support/relay.ts";
import { action, check, deskWith, linesOf } from "./support/desk.ts";

const nothing = "input: {}, output: { said: text() }";
/** Changes its ticket, and says what it did. */
const renames = action(
  "ticket.rename",
  'input: { ticket: id("ticket", { required: true }), title: text({ required: true }) }, output: { title: text() }',
  "await ctx.data.ticket.update(ticket, { title }); return { title };",
  "{ ticket, title }",
  'risk: "low", writes: ["ticket.title"]',
);
const onlyMember = action(
  "ticket.mine",
  "input: { word: text({ required: true }) }, output: { said: text() }",
  "return { said: word };",
  "{ word }",
);
const forbidden = action("ticket.burn", nothing, "return {};", "input", 'risk: "forbidden"');

test("S-024.2: an app without a leak passes, with a sample, with a member who has to ask, and with what nobody may do", async () => {
  const folder = await deskWith({
    actions: [renames, onlyMember, forbidden],
    samples: `export default {
      "ticket.mine": async (workspace) => ({ input: { word: "same" }, as: await workspace.member({ roles: ["agent"] }) }),
    };`,
    files: {
      "routes/hello.ts": `import { route } from "@unpublished/sdk";
        export const hello = route("GET /hello", { handle: () => "hello" });`,
      "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
        export const agent = defineRole("agent", { grants: [allow("ticket.mine"), allow("ticket.read")] });`,
    },
  });
  // Two at once: the same app gives the same report.
  const [report, again] = await Promise.all([check(folder), check(folder)]);
  assert.deepEqual([report.problems, report.untested, report.result], [[], [], "passed"]);
  assert.equal(report.routesNotTried, 1);
  // For each of both sides, by the system and by a member. The last one also by the member of its sample.
  const [create, update, remove, restore, rename, burn, mine] = [4, 4, 3, 3, 4, 2, 3];
  assert.deepEqual(report.tried, {
    ...{ collections: 1, relations: 0, actions: 7 },
    requests: 2 * (2 * (create + update + remove + restore + rename + burn) + 3 * mine),
  });
  assert.deepEqual(linesOf(again), linesOf(report));
  assert.deepEqual(await databasesOfTheKit(), []);
});
