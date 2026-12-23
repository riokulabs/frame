// A process of its own that takes jobs. A test starts it, and reads from its output which ones it got.
import { type DatabaseOptions, openDatabase, openPool } from "../../src/connect/connect.ts";
import { type HeldJob, jobStoreOf } from "../../src/jobs/jobs.ts";
import { tableOf } from "../../src/jobs/send.ts";
import { takeJobs } from "../../src/jobs/take.ts";
import { inWorkspace } from "../../src/transaction/transaction.ts";

const { password, workspace, mode, ...rest } = JSON.parse(process.env.TEST_OPTIONS ?? "");
const options: DatabaseOptions = { ...rest, max: 1, password: { reveal: () => password } };
const { engine } = options;
const say = (jobs: readonly HeldJob[]) => process.stdout.write(jobs.map(({ id }) => `${id}\n`).join(""));

/** Takes and ends jobs until none is left. */
async function takeAll(): Promise<void> {
  const database = await openDatabase(options);
  const store = jobStoreOf(database);
  let last = workspace;
  for (;;) {
    const next = await store.nextWorkspace(last);
    if (next === undefined) {
      break;
    }
    last = next;
    const jobs = await store.take(next, 4);
    say(jobs);
    for (const job of jobs) {
      await store.done(job);
    }
  }
  await database.close();
}

/** The same turn, but its question does not lock the rows, and another process has time to ask too. */
async function takeWithoutLock(): Promise<void> {
  const pool = await openPool(options);
  for (let turns = 0; turns < 20; turns += 1) {
    const jobs = await inWorkspace(engine, pool, "transaction", workspace, (query, work) => {
      const unlocked: typeof query = async (text, values) => {
        const answer = await query(text.replace(" FOR UPDATE SKIP LOCKED", ""), values);
        if (text.startsWith("SELECT")) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        return answer;
      };
      return takeJobs(tableOf(engine, unlocked, work), workspace, 4);
    });
    say(jobs);
  }
  await pool.close();
}

/** Has two jobs, and is about to take two more. Then it is gone, without a word to anybody. */
async function takeAndVanish(): Promise<void> {
  const database = await openDatabase(options);
  say(await jobStoreOf(database).take(workspace, 2));
  const pool = await openPool(options);
  await inWorkspace(engine, pool, "transaction", workspace, async (query, work) => {
    say(await takeJobs(tableOf(engine, query, work), workspace, 2));
    process.exit(0);
  });
}

await { takeAll, takeWithoutLock, takeAndVanish }[mode as "takeAll"]();
