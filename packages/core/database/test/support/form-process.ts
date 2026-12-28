// A server of an old or a new version, as a process of its own. The test says what it does, one line at a time, and it answers each one.
import { createInterface } from "node:readline";
import { type DatabaseOptions, openDatabase, poolOf } from "../../src/connect/connect.ts";
import { jobStoreOf } from "../../src/jobs/jobs.ts";
import { announce, fitsOver, withdraw } from "../../src/run/fits.ts";
import { startSigns, usualSignLimits } from "../../src/run/signs.ts";
import { inTransaction } from "../../src/transaction/transaction.ts";

const { password, own, id, history, isolated, ...rest } = JSON.parse(process.env.TEST_OPTIONS ?? "");
const options: DatabaseOptions = { ...rest, max: 3, password: { reveal: () => password } };
const { engine } = options;
const range = { own, reaches: { form: 1, version: "1" } };
const say = (what: unknown) => process.stdout.write(`${JSON.stringify(what)}\n`);

const database = await openDatabase(options);
/** That of one company, which is alone in it. */
const other = await openDatabase({ ...options, name: isolated });
const about = { role: "web", name: `version ${own}` } as const;
const server = { pool: poolOf(database), engine };
const problem =
  (await announce(database, history, id, about, other, range)) ?? (await fitsOver(server, history, range));
if (problem !== undefined) {
  await withdraw(database, id, other); // As an app does that is refused. `contract` would wait for its row.
  say(problem.code);
  process.exit(0);
}
const limits = { ...usualSignLimits, everyMs: 100, answerMs: 1000 };
const signs = startSigns(database, { history, processId: id, about, control: other, onFailure: say }, limits, range);
const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const next = async () => String((await lines.next()).value ?? "stop").split(" ");

type State = readonly [column: string, value: string | null][];
const poolIn = (where: string | undefined) => poolOf(where === "isolated" ? other : database);

/** As each version would write it. The old one knows nothing of the new column. */
const columnsOf = (stage: "old" | "both" | "new", state: string): State =>
  own < 2
    ? [["old_state", state]]
    : {
        old: [
          ["old_state", state],
          ["new_state", null],
        ] as const,
        both: [
          ["old_state", state],
          ["new_state", state],
        ] as const,
        new: [["new_state", state]] as const,
      }[stage].map(([column, value]) => [column, value]);
const text = (value: string | null) => (value === null ? "NULL" : `'${value}'`);
/** The note goes with the old state: whoever leaves out the one leaves out the other. */
const add = (member: string | undefined, state: State) => {
  const all: State = state.some(([column]) => column === "old_state") ? [...state, ["old_note", "x"]] : state;
  return `INSERT INTO sys_trial_member (id, ${all.map(([column]) => column).join(", ")})
    VALUES ('${member}', ${all.map(([, value]) => text(value)).join(", ")})`;
};
const change = (member: string | undefined, state: State) =>
  `UPDATE sys_trial_member SET ${state.map(([column, value]) => `${column} = ${text(value)}`).join(", ")} WHERE id = '${member}'`;

/** `begun` is called once it knows how it will write, and before it has locked anything. */
const write = (
  where: string | undefined,
  state: string,
  sql: (state: State) => string,
  begun: () => Promise<unknown> = async () => {},
) =>
  inTransaction(engine, poolIn(where), "transaction", async (query, work, stageOf) => {
    const stage = own < 2 ? "old" : await stageOf(2);
    await begun();
    await work(() => query(sql(columnsOf(stage, state)), []));
  });
/** Each statement sees what was saved before it, so a reader who still counts with the old form is seen too. */
const read = (where: string | undefined, begun: () => Promise<unknown> = async () => {}) =>
  inTransaction(engine, poolIn(where), "transaction", async (query, work, stageOf) => {
    const stage = own < 2 ? "old" : await stageOf(2);
    await begun();
    const { rows } = await work(() => query("SELECT * FROM sys_trial_member ORDER BY id", []));
    const stateOf = {
      old: ({ old_state }: (typeof rows)[number]) => old_state,
      both: ({ old_state, new_state }: (typeof rows)[number]) => new_state ?? old_state,
      new: ({ new_state }: (typeof rows)[number]) => new_state,
    }[stage];
    return rows.map((row) => `${row["id"]} ${stateOf(row)}`);
  });
/** The transaction goes on with the next line. */
const held = async () => {
  say("begun");
  await next();
};

async function takeAll(): Promise<readonly string[]> {
  const store = jobStoreOf(database);
  const taken: string[] = [];
  for (let last = "00000000-0000-0000-0000-000000000000"; ; ) {
    const workspace = await store.nextWorkspace(last);
    if (workspace === undefined) {
      return taken;
    }
    last = workspace;
    for (const job of await store.take(workspace, 1)) {
      taken.push(job.id);
      await store.done(job);
    }
  }
}

say("ready");
for (;;) {
  const [what, member, where] = await next();
  if (what === "add") {
    await write(where, "active", (state) => add(member, state));
    say("added");
  } else if (what === "set") {
    await write("shared", String(where), (state) => change(member, state));
    say("saved");
  } else if (what === "begin-set") {
    await write("shared", String(where), (state) => change(member, state), held);
    say("saved");
  } else if (what === "read") {
    say(await read(member));
  } else if (what === "begin-read") {
    say(await read("shared", held));
  } else if (what === "stage") {
    say(await inTransaction(engine, poolIn("shared"), "read", (_, __, stageOf) => stageOf(2)));
  } else if (what === "take") {
    say(await takeAll());
  } else {
    await signs.stop();
    await withdraw(database, id, other);
    await Promise.all([database.close(), other.close()]);
    say("stopped");
    process.exit(0);
  }
}
