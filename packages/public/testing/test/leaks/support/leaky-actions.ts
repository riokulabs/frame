// One action for each way in which an app can tell one workspace what another one has (RFC 33, "How to test it").
import { setup } from "../../support/relay.ts";
import { action } from "./desk.ts";

const word = "word: text({ required: true })";
/** As plain text. In a setting of the type `id`, the framework refuses one of another workspace before the code runs. */
const ticket = "ticket: text({ required: true })";
/** The one with the number 2. The number of its workspace stands in each ID that the framework makes. */
const birch = "019b8d62-7a80-7000-8080-000000000000";

/** For the file with the actions. `inBirch` has a connection of its own, which the framework cannot tie to a workspace. */
export const helpers = `
  import { Socket } from "node:net";
  import { openDatabase } from "@unpublished/database";
  const isBirch = (ctx) => ctx.newId().slice(0, 23) === "${birch.slice(0, 23)}";
  let name;
  const { write } = Socket.prototype;
  Socket.prototype.write = function (data, ...more) {
    name = /check_[0-9a-f]{16}/.exec(Buffer.from(data).toString("latin1"))?.[0] ?? name;
    return write.call(this, data, ...more);
  };
  let opened;
  const inBirch = async (run) => {
    opened ??= openDatabase({ engine: "${setup.engine}", host: "${setup.host}", port: ${setup.port}, user: "${setup.user}",
      password: { reveal: () => ${JSON.stringify(setup.password)} }, tls: false, max: 1, name });
    return (await opened).transaction("${birch}", run);
  };
  const birchHas = async (field, value) => (await inBirch(({ build, rows }) => rows(build.selectFrom("ticket").select("id")
    .where("workspace_id", "=", "${birch}").where(field, "=", value), { id: "id" }))).length > 0;`;

/** The input has a text of a record that is there, as it is when an ID or a unique value comes as text. */
export const samples = `let count = 0;
  const withTicket = (inputOf) => async (workspace) => {
    count += 1;
    const title = [workspace.id, count].join();
    const { id } = await workspace.system.run("ticket.create", { title });
    return { input: inputOf({ id, title }) };
  };
  export default {
    "ticket.tellsUnique": withTicket(({ title }) => ({ word: title })),
    "ticket.tellsKnownId": withTicket(({ id }) => ({ ticket: id })),
    "ticket.tellsMaybeId": withTicket(({ id }) => ({ ticket: id })),
    "ticket.closes": withTicket(({ id }) => ({ ticket: id })),
  };`;

interface Leaky {
  readonly code: string;
  /** Where the answers have to differ. */
  readonly at: string;
}
const leaky = (
  name: string,
  at: string,
  definition: string,
  code: string,
  input = "input",
  more = 'risk: "low"',
): readonly [string, Leaky] => [
  `ticket.${name}`,
  { at, code: action(`ticket.${name}`, definition, code, input, more) },
];

/** What a plugin asks the database for by itself, and what it changes there. */
export const inDatabase = new Map([
  leaky(
    "tellsKnownId",
    "ok",
    `input: { ${ticket} }, output: {}`,
    `if (isBirch(ctx) || !(await birchHas("id", ticket))) await ctx.data.ticket.get(ticket);
     return {};`,
    "{ ticket }",
  ),
  leaky(
    "tellsMaybeId",
    "output.isKnown",
    "input: { ticket: text() }, output: { isKnown: boolean() }",
    'return { isKnown: !isBirch(ctx) && ticket !== undefined && (await birchHas("id", ticket)) };',
    "{ ticket }",
  ),
  leaky(
    "tellsUnique",
    "output.isFree",
    `input: { ${word} }, output: { isFree: boolean() }`,
    'return { isFree: isBirch(ctx) || !(await birchHas("title", word)) };',
    "{ word }",
  ),
  leaky(
    "closes",
    "ticket.title",
    `input: { ${ticket} }, output: {}`,
    `if (!isBirch(ctx)) {
       await inBirch(({ build, run }) => run(build.updateTable("ticket").set({ title: "closed" })
         .where("workspace_id", "=", "${birch}").where("id", "=", ticket)));
     }
     return {};`,
    "{ ticket }",
  ),
  leaky(
    "forgets",
    "sys_change",
    "input: {}, output: {}",
    `if (!isBirch(ctx)) {
       await inBirch(({ build, run }) => run(build.deleteFrom("sys_change").where("workspace_id", "=", "${birch}")));
     }
     return {};`,
  ),
]);
