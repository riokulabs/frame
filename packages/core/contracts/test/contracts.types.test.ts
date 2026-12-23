import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

// Contracts that must not compile are written into a file, and the compiler says which lines it refuses.
// Each contract gets two lines: one of a plugin that calls the operation, one of a provider that has it.

const declarations = `
declare class Money { amount: number; constructor(amount: number) }
declare abstract class AbstractMoney { amount: number }
declare class PrivateMoney { amount: number; private constructor() }
declare class ProtectedMoney { amount: number; protected constructor() }
`;
const kinds = [
  ...[
    "any",
    "unknown",
    "object",
    "{}",
    "() => void",
    "(() => void) & { a: string }",
    "Date",
    "Map<string, string>",
    "Uint8Array",
  ],
  ...["typeof Money", "typeof AbstractMoney", "typeof PrivateMoney", "typeof ProtectedMoney", "{ prototype: string }"],
];
const plain = "{ a: string }";
const pair = (input: string, output: string) => `{ input: ${input}; output: ${output} }`;

const refused = [
  ...kinds.flatMap((kind) =>
    [kind, `{ field: ${kind} }`, `{ field?: ${kind} }`].flatMap((type) => [pair(type, "string"), pair(plain, type)]),
  ),
  ...["string", "string[]", `${plain} | string[]`, "never", '{ kind: "a" } & { kind: "b" }'].map((input) =>
    pair(input, "string"),
  ),
  ...["undefined", "string | undefined"].map((output) => pair(plain, output)),
  `(input: ${plain}) => Promise<string>`,
];
const accepted = [
  pair("{ to: string; template: string; key: string }", "{ id: string }"),
  pair("{ list: { n: number }[]; none: null; missing?: string; open: boolean | undefined }", "(string | null)[]"),
  pair("{ a: string; b?: never } | { b: string; a?: never }", "null"),
  pair("{ data: Json }", "Json"),
];

/** Lines that stand alone, by what they show, and whether they compile. */
const single: [name: string, line: string, compiles: boolean][] = [
  ["the good operation of a contract with a bad one", 'mixed.good({ a: "x" });', true],
  ["the bad one", "mixed.bad(nothing);", false],
  ["a service with its operation", 'export const s1: Service<Good> = { good: async () => "x" };', true],
  ["a service without an operation", "export const s2: Service<Good> = {};", false],
  ["a service with a wrong output", "export const s3: Service<Good> = { good: async () => 1 };", false],
  ["a call with a wrong input", "good.good({ a: 1 });", false],
];

const cases = [...refused, ...accepted].flatMap((operation, index) => [
  {
    name: `caller: ${operation}`,
    line: `(null as unknown as Client<{ op: ${operation} }>).op(nothing);`,
    compiles: index >= refused.length,
  },
  {
    name: `provider: ${operation}`,
    line: `export const p${index}: Service<{ op: ${operation} }> = { op: async () => nothing };`,
    compiles: index >= refused.length,
  },
]);
const all = [...cases, ...single.map(([name, line, compiles]) => ({ name, line, compiles }))];

const contracts = fileURLToPath(new URL("../src/index.ts", import.meta.url));
const compiler = join(dirname(fileURLToPath(import.meta.resolve("typescript/package.json"))), "bin/tsc");
const head = `import type { Client, Json, Service } from ${JSON.stringify(contracts)};
${declarations}
interface Good { good: ${pair(plain, "string")} }
declare const nothing: never;
declare const good: Client<Good>;
declare const mixed: Client<Good & { bad: ${pair("Date", "string")} }>;
export type { Json };
`;

let folder = "";
before(async () => {
  folder = await mkdtemp(join(tmpdir(), "contracts-"));
  await writeFile(join(folder, "package.json"), '{ "type": "module" }');
  await writeFile(join(folder, "cases.ts"), head + all.map(({ line }) => line).join("\n"));
});
after(() => rm(folder, { recursive: true }));

/** The names of the cases that the compiler refuses. A mistake anywhere else stands there as the compiler gives it. */
async function refusedWith(exactOptional: boolean): Promise<string[]> {
  const options = ["--noEmit", "--strict", "--pretty", "false", "--target", "es2024", "--module", "nodenext"];
  options.push("--allowImportingTsExtensions", "--allowUnreachableCode", "true", "--types", "");
  options.push("--exactOptionalPropertyTypes", String(exactOptional), "cases.ts");
  const output = await new Promise<string>((resolve) => {
    execFile(process.execPath, [compiler, ...options], { cwd: folder }, (_error, stdout) => resolve(stdout));
  });
  const before = head.split("\n").length;
  const names = output
    .split("\n")
    .filter((line) => /^\S/.test(line))
    .map((line) => all[Number(/^cases\.ts\((\d+),/.exec(line)?.[1]) - before]?.name ?? line);
  return [...new Set(names)];
}

for (const exactOptional of [true, false]) {
  test(`RFC 8 rules 3, 4 and 6: what is not plain data does not compile, exactOptionalPropertyTypes ${exactOptional}`, async () => {
    assert.deepEqual(
      await refusedWith(exactOptional),
      all.filter(({ compiles }) => !compiles).map(({ name }) => name),
    );
  });
}
