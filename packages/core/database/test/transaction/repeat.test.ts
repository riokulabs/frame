import assert from "node:assert/strict";
import { test } from "node:test";
import type { Line } from "../../src/connect/connect.ts";
import { DatabaseError } from "../../src/transaction/errors.ts";
import { repeat, runOnce, tryAgain } from "../../src/transaction/repeat.ts";

type Query = Line["query"];

const serverError = (code: string | number) =>
  new DatabaseError("database.failed", "The database refused a statement.", { code });

/** A server that notes what arrives. A text in `failures` fails as often as it has errors there. */
function serverWith(failures: Readonly<Record<string, readonly Error[]>> = {}) {
  const left = new Map(Object.entries(failures).map(([text, errors]) => [text, [...errors]]));
  const arrived: string[] = [];
  const answer = async (text: string) => {
    arrived.push(text);
    const error = left.get(text)?.shift();
    if (error !== undefined) {
      throw error;
    }
    return { rows: [], columns: [], types: [], count: 1 };
  };
  const transaction = {
    query: answer,
    commit: async () => void (await answer("commit")),
    undo: async () => void (await answer("undo")),
  };
  const pauses: number[] = [];
  const call = <T>(run: (query: Query) => Promise<T>) =>
    repeat(
      () => runOnce(transaction, (work) => run((text) => work(() => answer(text)))),
      undefined,
      async (ms) => void pauses.push(ms),
    );
  return { arrived, call, pauses };
}

/** What the function does with the error of a statement. */
const other = new Error("another one");
const functions: Readonly<Record<string, (query: Query) => Promise<unknown>>> = {
  "lets it pass": (query) => query("a", []),
  "catches it": (query) => query("a", []).catch(() => "fine"),
  "throws another one": (query) =>
    query("a", []).catch(() => {
      throw other;
    }),
};

test("RFC 16 rule 14: what the function returns is saved, and what it throws undoes all", async () => {
  const good = serverWith();
  assert.equal(await good.call(async (query) => (await query("a", [])).count), 1);
  assert.deepEqual(good.arrived, ["a", "commit"]);

  const bad = serverWith();
  await assert.rejects(
    bad.call(async (query) => {
      await query("a", []);
      throw other;
    }),
    (error) => error === other,
  );
  assert.deepEqual(bad.arrived, ["a", "undo"]);
});

for (const [name, run] of Object.entries(functions)) {
  test(`RFC 16 rule 16: a failed statement undoes all when the function ${name}`, async () => {
    const failed = serverError("23505");
    const { arrived, call } = serverWith({ a: [failed] });
    await assert.rejects(call(run), (error) => error === (name === "throws another one" ? other : failed));
    assert.deepEqual(arrived, ["a", "undo"]);
  });

  test(`RFC 16 rule 18: a conflict runs the function again when it ${name}`, async () => {
    const { arrived, call } = serverWith({ a: [serverError("40P01")] });
    await call(run);
    assert.deepEqual(arrived, ["a", "undo", "a", "commit"]);
  });
}

test("RFC 16 rule 17: after a failed statement, the next ones give its error and do not reach the server", async () => {
  const failed = serverError("23505");
  for (const together of [false, true]) {
    const { arrived, call } = serverWith({ a: [failed] });
    const seen: unknown[] = [];
    await assert.rejects(
      call(async (query) => {
        const all: Promise<unknown>[] = [];
        for (const text of ["a", "b", "c"]) {
          all.push(query(text, []).catch((error) => seen.push(error)));
          await (together ? undefined : all.at(-1));
        }
        await Promise.all(all);
      }),
    );
    assert.deepEqual(arrived, ["a", "undo"], `together: ${together}`);
    assert.ok(seen.length === 3 && seen.every((error) => error === failed));
  }
});

test("RFC 16 rule 17: after a failed statement, none reaches the server before all is undone", async () => {
  for (let steps = 0; steps < 20; steps += 1) {
    const { arrived, call } = serverWith({ a: [serverError("23505")] });
    const later = async (query: Query) => {
      await query("a", []).catch(() => {});
      for (let step = 0; step < steps; step += 1) {
        await undefined;
      }
      await query("b", []);
    };
    await assert.rejects(
      call(async (query) => {
        later(query).catch(() => {});
      }),
    );
    await new Promise(setImmediate);
    assert.deepEqual(arrived.slice(0, 2), ["a", "undo"], `${steps} steps`);
  }
});

test("RFC 16 rule 18: only these errors of the server repeat, also while saving", async () => {
  const cases = {
    again: ["40001", "40P01", "55P03", 1213, 1205, 1020, 1412],
    once: ["23505", "40002", 1062, "1213", 40001],
  };
  for (const text of ["a", "commit"]) {
    for (const code of cases.again) {
      const { arrived, call } = serverWith({ [text]: [serverError(code)] });
      await call((query) => query("a", []));
      assert.equal(arrived.filter((one) => one === "a").length, 2, `${code} at ${text}`);
    }
    for (const code of cases.once) {
      const { arrived, call } = serverWith({ [text]: [serverError(code)] });
      await assert.rejects(
        call((query) => query("a", [])),
        { cause: { code } },
      );
      assert.equal(arrived.filter((one) => one === "a").length, 1, `${code} at ${text}`);
    }
  }
});

test("RFC 16 rule 18: tryAgain repeats, also after a failed statement, and an error that only looks like one does not", async () => {
  const { arrived, call } = serverWith({ a: [serverError("23505")] });
  await call((query) =>
    query("a", []).catch(() => {
      throw tryAgain();
    }),
  );
  assert.deepEqual(arrived, ["a", "undo", "a", "commit"]);

  // Such as one from a call to another database: this transaction had no conflict.
  const foreign = serverError("40001");
  const second = serverWith();
  await assert.rejects(
    second.call(() => Promise.reject(foreign)),
    (error) => error === foreign,
  );
  assert.deepEqual(second.arrived, ["undo"]);
});

test("RFC 16 rule 19: after 4 tries it is a conflict, with random pauses of up to 50, 100 and 200 ms", async () => {
  const { arrived, call, pauses } = serverWith({ a: Array.from({ length: 9 }, () => serverError(1205)) });
  await assert.rejects(call(functions["catches it"] as (query: Query) => Promise<unknown>), {
    name: "DatabaseError",
    code: "database.conflict",
    cause: { code: 1205 },
  });
  assert.deepEqual(arrived, ["a", "undo", "a", "undo", "a", "undo", "a", "undo"]);
  assert.equal(pauses.length, 3);
  for (const [at, longest] of [50, 100, 200].entries()) {
    const ms = pauses[at] ?? -1;
    assert.ok(ms >= 0 && ms <= longest, `${ms} of ${longest}`);
  }

  await assert.rejects(
    serverWith().call(() => Promise.reject(tryAgain())),
    { code: "database.conflict" },
  );
});

test("RFC 16 rules 16 and 24: a statement that nobody waited for is waited for, and its error undoes all", async () => {
  const failed = serverError("23505");
  for (const thrown of [undefined, other]) {
    const arrived: string[] = [];
    const late = Promise.withResolvers<never>();
    const transaction = {
      query: (text: string) => {
        arrived.push(text);
        return late.promise;
      },
      commit: async () => void arrived.push("commit"),
      undo: async () => void arrived.push("undo"),
    };
    const ending = runOnce(transaction, async (work) => {
      void work(() => transaction.query("a"));
      if (thrown !== undefined) {
        throw thrown;
      }
    });
    const checked = assert.rejects(ending, (error) => error === (thrown ?? failed));
    await new Promise(setImmediate);
    assert.deepEqual(arrived, ["a"]);
    late.reject(failed);
    await checked;
    assert.deepEqual(arrived, ["a", "undo"]);
  }
});

test("RFC 16 rules 16 and 24: one that starts when a forgotten one is done is waited for too", async () => {
  const failed = serverError("23505");
  const { arrived, call } = serverWith({ b: [failed] });
  await assert.rejects(
    call(async (query) => {
      void query("a", [])
        .then(() => query("b", []))
        .catch(() => {});
    }),
    (error) => error === failed,
  );
  assert.deepEqual(arrived, ["a", "b", "undo"]);
});

test("RFC 16 rules 16 and 24: a statement that starts around the end is known before the saving, or comes after it", async () => {
  const failed = serverError("23505");
  const orders = new Set<string>();
  for (let steps = 0; steps < 20; steps += 1) {
    const { arrived, call } = serverWith({ a: [failed] });
    const later = async (query: Query) => {
      for (let step = 0; step < steps; step += 1) {
        await undefined;
      }
      await query("a", []);
    };
    const ending = call(async (query) => {
      later(query).catch(() => {});
    });
    const isSaved = await ending.then(
      () => true,
      () => false,
    );
    await new Promise(setImmediate);
    assert.equal(isSaved, arrived[0] === "commit", `${steps} steps`);
    orders.add(arrived.join());
  }
  assert.deepEqual([...orders], ["a,undo", "commit,a"]);
});

test("RFC 16 rule 25: one that comes too late and that nobody waits for does not end the process either", async () => {
  const { arrived, call } = serverWith({ b: [serverError("23505")] });
  let kept: Query | undefined;
  await call(async (query) => {
    kept = query;
  });
  void kept?.("b", []);
  await new Promise(setImmediate);
  assert.deepEqual(arrived, ["commit", "b"]);
});

test("RFC 16 rule 16: a statement that nobody waited for does not end the process when it fails at once", async () => {
  const failed = serverError("23505");
  const { arrived, call } = serverWith({ a: [failed] });
  await assert.rejects(
    call(async (query) => {
      void query("a", []);
      await new Promise(setImmediate);
    }),
    (error) => error === failed,
  );
  assert.deepEqual(arrived, ["a", "undo"]);
});
