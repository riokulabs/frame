// The process in which the code of a migration runs, and what comes back from it.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { type CodeLimits, openCode, type RecordValues } from "../../../src/run/by-code/closed-process.ts";

const quick: CodeLimits = {
  groupMs: 5000,
  recordMs: 1500,
  mostRecords: 1000,
  mostBytes: 8_000_000,
  memoryBytes: 512_000_000,
  groupsOfProcess: 50,
};
const withChange = (change: string, before = "") => `import { changeRecords } from "@unpublished/sdk";
${before}
export default changeRecords<any, any>()("customer", { from: ["first", "last"], to: ["fullName"], ${change} });`;
const records: RecordValues[] = [
  { first: "Ana", last: "Lind" },
  { first: "Tom", last: null },
];

async function workedOut(text: string, given: readonly RecordValues[] = records, limits = quick) {
  const opened = await openCode({ file: "migrations/next.ts", text }, limits);
  if (!opened.ok) {
    return { problems: opened.problems, results: undefined, hasPrinted: false };
  }
  try {
    const worked = await opened.code.work(0, "acme", given);
    const hasPrinted = opened.code.hasPrinted();
    return worked.ok
      ? { problems: [], results: worked.results, hasPrinted }
      : { problems: worked.problems, results: undefined, hasPrinted };
  } finally {
    opened.code.close();
  }
}

test("(S) the code reaches no file, network, program or password, also not by a link in the framework, and nobody hears what it prints", async (t) => {
  const server = createServer(() => assert.fail("It has connected.")).listen(0, "127.0.0.1");
  t.after(() => server.close());
  const folder = mkdtempSync(join(tmpdir(), "closed-"));
  const secret = join(folder, "secret.txt");
  writeFileSync(secret, "the-password");
  const link = join(dirname(fileURLToPath(import.meta.resolve("@unpublished/contracts"))), `link-${process.pid}.js`);
  symlinkSync(secret, link);
  t.after(() => {
    rmSync(link);
    rmSync(folder, { recursive: true });
  });
  process.env["CLOSED_TEST_PASSWORD"] = "the-password";
  t.after(() => delete process.env["CLOSED_TEST_PASSWORD"]);
  await new Promise((listening) => server.once("listening", listening));
  const { port } = server.address() as { port: number };
  const before = `
import { kill } from "node:process";
const builtin = (name: string): any => (process as any).getBuiltinModule(name);
const tries: Record<string, () => unknown> = {
  file: () => builtin("fs").readFileSync(${JSON.stringify(secret)}, "utf8"),
  link: () => builtin("fs").readFileSync(${JSON.stringify(link)}, "utf8"),
  write: () => builtin("fs").writeFileSync(${JSON.stringify(join(folder, "new"))}, "a"),
  program: () => { const { error } = builtin("child_process").spawnSync("ls"); throw error; },
  signal: () => kill(process.pid, 0),
  debug: () => (process as any)._debugProcess(process.pid),
  worker: () => new (builtin("worker_threads").Worker)("1", { eval: true }),
  connect: () => { throw connected; },
};
const connected = await new Promise((told) => {
  try {
    builtin("net").connect(${port}, "127.0.0.1").on("error", told).on("connect", () => told({ code: "connected" }));
  } catch (error) {
    told(error);
  }
});
const heard = Object.entries(tries).map(([name, work]) => {
  try { return name + ": " + String(work()); } catch (error: any) { return name + ": " + (error.code ?? error.name); }
});
console.log("the-password", process.env.CLOSED_TEST_PASSWORD);
`;
  const change = `change({ first }: any) { console.error(first); return { fullName: heard.join(", ") + Object.keys(process.env) }; }`;
  const { results, hasPrinted } = await workedOut(withChange(change, before));
  const no = "ERR_ACCESS_DENIED";
  const told = `file: ${no}, link: ${no}, write: ${no}, program: ${no}, signal: TypeError, debug: TypeError, worker: ${no}, connect: ${no}TZ`;
  assert.deepEqual([results, hasPrinted], [records.map(() => ({ values: { fullName: told } })), true]);
});

test("(S) a value that the code keeps never gets to the next company, wherever it keeps it, and the run says why it ends", async (t) => {
  const change = `change({ first, last }: any) {
    const all: any = Object.prototype;
    const found = [kept, (globalThis as any).kept, all.kept, process.env.KEPT].map((one) => one ?? "none");
    if (first === "keep") {
      kept = last;
      (globalThis as any).kept ??= last;
      all.kept ??= last;
      process.env.KEPT ??= last;
    }
    // Its own result is the same both times, so nothing else notices what it keeps.
    return { fullName: first === "keep" ? "kept" : found.join() };
  }`;
  const file = { file: "migrations/next.ts", text: withChange(change, "let kept: any;") };
  const opened = await openCode(file, quick);
  assert.ok(opened.ok);
  t.after(() => opened.code.close());
  assert.deepEqual(await opened.code.work(0, "acme", [{ first: "keep", last: "of Acme" }]), {
    ok: true,
    results: [{ values: { fullName: "kept" } }],
  });
  assert.deepEqual(await opened.code.work(0, "birch", [{ first: "look", last: null }]), {
    ok: true,
    results: [{ values: { fullName: "none,none,none,none" } }],
  });
  const text = withChange(
    "change({ last }: any) { const old = kept; kept = last; return { fullName: old }; }",
    "let kept: any = null;",
  );
  const { problems } = await workedOut(text);
  assert.deepEqual(
    problems.map(({ code, message }) => [code, message]),
    [["migration.invalid_code", "The code gave two different results for the same record."]],
  );
});

test("a record that does not work is left, with its place and never its value, and the others are done", async () => {
  const change = `change({ first, last }: any) {
    if (first === "never") { for (;;) {} }
    if (last === null) {
      throw new Error("secret " + first);
    }
    return { fullName: first + " " + last };
  }`;
  const { results } = await workedOut(
    withChange(change),
    [...records, { first: "never", last: "a" }, { first: "Kim", last: "Berg" }],
    {
      ...quick,
      groupMs: 400,
      recordMs: 400,
    },
  );
  assert.deepEqual(results, [
    { values: { fullName: "Ana Lind" } },
    { left: "threw", at: { line: 6, column: 13 } },
    { left: "no answer" },
    { values: { fullName: "Kim Berg" } },
  ]);
});

test("texts of 1 MB in 20 records come back, each at its record", async () => {
  const large = "x".repeat(1_000_000);
  const given = Array.from({ length: 20 }, (_, at) => ({ first: `${at}`, last: large }));
  const { results } = await workedOut(
    withChange("change({ first, last }: any) { return { fullName: first + last.length }; }"),
    given,
    { ...quick, groupsOfProcess: 5000 },
  );
  assert.deepEqual(
    results?.map((one) => ("values" in one ? one.values["fullName"] : one)),
    given.map(({ first }) => `${first}1000000`),
  );
});

test("a record for which the code takes too much memory is left, and the others are done", async () => {
  const change = `change({ first }: any) {
    const kept: unknown[] = [];
    while (first === "large" && kept.length < 50) { kept.push(Buffer.alloc(20_000_000, 1)); }
    return { fullName: first };
  }`;
  const { results } = await workedOut(withChange(change), [{ first: "Ana" }, { first: "large" }, { first: "Kim" }], {
    ...quick,
    memoryBytes: 300_000_000,
  });
  assert.deepEqual(results, [{ values: { fullName: "Ana" } }, { left: "no answer" }, { values: { fullName: "Kim" } }]);
});

test("for a trial: what a process for each company costs", async () => {
  const text = withChange("change({ first }: any) { return { fullName: first }; }");
  const timeOf = async (companies: number, atOnce: number) => {
    const from = performance.now();
    await Promise.all(
      Array.from({ length: atOnce }, async (_, own) => {
        const opened = await openCode({ file: "migrations/next.ts", text }, quick);
        assert.ok(opened.ok);
        for (let one = own; one < companies; one += atOnce) {
          const worked = await opened.code.work(0, `company ${one}`, records);
          assert.ok(worked.ok);
        }
        opened.code.close();
      }),
    );
    return performance.now() - from;
  };
  await timeOf(10, 1);
  const found: string[] = [];
  for (const [companies, atOnce] of [
    [1, 1],
    [100, 1],
    [100, 2],
    [100, 4],
    [100, 8],
  ] as const) {
    const took = await timeOf(companies, atOnce);
    found.push(`COST ${companies} companies, ${atOnce} at once: ${took.toFixed(0)} ms, ${(took / companies).toFixed(1)} each`);
  }
  assert.fail(`\n${found.join("\n")}\n`);
});
