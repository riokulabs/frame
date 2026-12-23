// Four files whose ending is known. They run in real containers before the tests of the packages.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Ending, RealCase } from "./containers.ts";

// With the guard, which shows that the container lets it pass. It also keeps these files from doing harm elsewhere.
const start =
  'import "./in-container.ts";\nimport assert from "node:assert/strict";\nimport { test } from "node:test";\n';

/** Passes only within the limits that containers.ts asks for. */
const limits = (version: string) => `${start}
import { readFileSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";

const limit = (name) => readFileSync("/sys/fs/cgroup/" + name, "utf8").trim();

test("the limits hold", () => {
  assert.equal(process.version, "v${version}", "the image and .node-version");
  assert.equal(limit("memory.max"), String(512 * 1024 ** 2));
  assert.equal(limit("cpu.max"), "100000 100000");
  assert.equal(limit("pids.max"), "256");
  assert.deepEqual(Object.keys(networkInterfaces()).filter((name) => name !== "lo"), []);
  assert.throws(() => writeFileSync("written", ""), { code: "EROFS" });
  writeFileSync("/tmp/written", "");
});
`;

/** Writes the files below `folder`. `root` is the repository. */
export function realCases(root: string, folder: string): RealCase[] {
  const version = readFileSync(join(root, ".node-version"), "utf8").trim();
  const cases: [name: string, text: string, ends: Ending, seconds: number][] = [
    ["a file that passes", limits(version), 0, 30],
    ["a file that fails", `${start}test("fails", () => assert.fail());\n`, 1, 30],
    [
      "a file that never ends",
      `${start}test("waits", () => new Promise(() => setInterval(() => {}, 1000)));\n`,
      "stopped",
      2,
    ],
    [
      "a file that ends its parent",
      `${start}test("kills", () => new Promise((done) => {
  process.kill(process.ppid, "SIGKILL");
  setTimeout(done, 500);
}));\n`,
      137,
      30,
    ],
  ];
  mkdirSync(folder, { recursive: true });
  copyFileSync(join(import.meta.dirname, "in-container.ts"), join(folder, "in-container.ts"));
  return cases.map(([name, text, ends, seconds]) => {
    const file = `${name.replaceAll(" ", "-")}.container.mjs`;
    writeFileSync(join(folder, file), text);
    return { name, root: folder, file, seconds, ends };
  });
}
