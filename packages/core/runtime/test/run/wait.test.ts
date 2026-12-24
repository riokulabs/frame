// How an app waits for its database, without one: the attempts, the pauses and what is said come from the test.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Opened } from "../../src/run/open.ts";
import { waitUntilOpen } from "../../src/run/wait.ts";

type Problem = Extract<Opened, { ok: false }>["problem"];
const because = (code: string, message = "Not now."): Problem =>
  ({ code, message, where: [], fix: "wait." }) as unknown as Problem;
const ready = { ok: true, open: {} } as unknown as Opened;

/** Each attempt has the next answer. The last one has to end the waiting. */
const wait = (...answers: (Problem | "ready")[]) => waitWith(new AbortController(), {}, ...answers);
/** `at` asks for a stop during the attempt or the pause with this number, which then never ends. */
async function waitWith(
  stop: AbortController,
  at: { readonly attempt?: number; readonly pause?: number },
  ...answers: (Problem | "ready")[]
) {
  const never = new Promise<never>(() => {});
  const [said, pauses, done]: [string[], number[], string[]] = [[], [], []];
  const outcome = await waitUntilOpen(
    {
      async attempt() {
        if (done.push("attempt") === at.attempt) {
          stop.abort();
          return never;
        }
        const next = answers.shift() ?? assert.fail("It went on after the end.");
        return next === "ready" ? ready : { ok: false, problem: next };
      },
      async giveUp() {
        done.push("gave up");
      },
    },
    ({ code, message }) => said.push(`${code} ${message}`),
    stop.signal,
    async (milliseconds) => {
      if (pauses.push(milliseconds) === at.pause) {
        stop.abort();
        await never;
      }
    },
  );
  return { outcome, said, pauses, done };
}

test("RFC 20 rule 37: each of the six codes means waiting", async () => {
  for (const code of [
    "migration.not_applied",
    "database.unavailable",
    "database.busy",
    "database.too_slow",
    "database.conflict",
    "database.outcome_unknown",
  ]) {
    assert.deepEqual(
      await wait(because(code), "ready"),
      { outcome: ready, said: [`${code} Not now.`], pauses: [1_000], done: ["attempt", "attempt"] },
      code,
    );
  }
});

test("RFC 20 rule 37: the pauses are 1 second, then twice as long each time, up to 30", async () => {
  const { pauses } = await wait(...Array(8).fill(because("database.unavailable")), "ready");
  assert.deepEqual(pauses, [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
});

test("RFC 20 rule 40: a reason is said once, and again after another one", async () => {
  const [away, locked] = [because("database.unavailable"), because("database.unavailable", "It has the code 28P01.")];
  const early = because("migration.not_applied");
  const { said } = await wait(away, away, locked, locked, early, early, away, "ready");
  assert.deepEqual(said, [
    "database.unavailable Not now.",
    "database.unavailable It has the code 28P01.",
    "migration.not_applied Not now.",
    "database.unavailable Not now.",
  ]);
});

test("RFC 20 rule 38: with any other code it ends, and first takes back what it wrote", async () => {
  for (const code of [
    ...["migration.release_too_old", "migration.changed", "migration.missing", "migration.invalid_file"],
    ...["database.unsupported_server", "database.failed", "database.reference", "database.unique"],
    ...["workspace.missing", "workspace.list_elsewhere", "a.code_of_later"],
  ]) {
    const problem = because(code);
    const { outcome, ...rest } = await wait(because("database.unavailable"), problem);
    assert.deepEqual(outcome, { ok: false, problem });
    assert.deepEqual(rest, {
      ...{ said: ["database.unavailable Not now."], pauses: [1_000] },
      done: ["attempt", "attempt", "gave up"],
    });
  }
});

test("RFC 20 rule 38: it also takes that back when something unknown is thrown", async () => {
  let gaveUp = 0;
  const attempt = () => Promise.reject(new Error("a mistake of ours"));
  const giveUp = async () => {
    gaveUp += 1;
  };
  await assert.rejects(
    waitUntilOpen({ attempt, giveUp }, () => assert.fail("It waits."), new AbortController().signal),
    /a mistake of ours/u,
  );
  assert.equal(gaveUp, 1);
});

test("RFC 20 rule 41: a stop ends it at once, whenever it comes, and first takes back what it wrote", async () => {
  const away = because("database.unavailable");
  const said = ["database.unavailable Not now."];
  assert.deepEqual(await waitWith(new AbortController(), { pause: 2 }, away, away, "ready"), {
    ...{ outcome: undefined, said, pauses: [1_000, 2_000] },
    done: ["attempt", "attempt", "gave up"],
  });
  assert.deepEqual(await waitWith(new AbortController(), { attempt: 2 }, away, "ready"), {
    ...{ outcome: undefined, said, pauses: [1_000] },
    done: ["attempt", "attempt", "gave up"],
  });
  const stopped = new AbortController();
  stopped.abort();
  assert.deepEqual(await waitWith(stopped, {}, "ready"), {
    ...{ outcome: undefined, said: [], pauses: [] },
    done: ["gave up"],
  });
});
