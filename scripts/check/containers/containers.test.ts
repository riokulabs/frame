import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { image, testInContainers } from "./containers.ts";

const folder = mkdtempSync(join(tmpdir(), "containers-"));
after(() => rmSync(folder, { recursive: true }));

/** A program in the place of podman. It writes down how it was called and does what `behavior` says. */
function standIn(name: string, behavior: string): { program: string; calls: () => string[][] } {
  const program = join(folder, name);
  const log = `${program}.log`;
  writeFileSync(log, "");
  writeFileSync(
    program,
    `#!${process.execPath}
const { appendFileSync } = require("node:fs");
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + "\\n");
const file = args.at(-1);
${behavior}
`,
    { mode: 0o755 },
  );
  const calls = () =>
    readFileSync(log, "utf8")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line));
  return { program, calls };
}

async function run(program: string, files: string[], seconds = 60) {
  const lines: string[] = [];
  const passed = await testInContainers({
    root: "/repo",
    files,
    program,
    seconds,
    atOnce: 1,
    cases: [],
    report: (line) => lines.push(line),
  });
  return { passed, lines };
}

const passes = 'if (args[0] === "run") console.log("✔ works (1ms)\\nℹ pass 1\\nℹ skipped 0");';

test("each file gets a container of its own with limits, and nothing of the computer", async () => {
  const { program, calls } = standIn("limits", passes);
  const { passed, lines } = await run(program, ["tests/a.container.ts", "tests/b.container.ts"]);
  assert.deepEqual(
    [passed, lines],
    [
      true,
      [
        "ok     tests/a.container.ts (1 passed, 0 skipped)",
        "ok     tests/b.container.ts (1 passed, 0 skipped)",
        "test:container passed",
      ],
    ],
  );
  assert.ok(!process.getActiveResourcesInfo().includes("Timeout"), "a timer would keep the command from ending");
  const [fetched, first = [], second = [], ...others] = calls();
  assert.deepEqual([fetched, others], [["image", "exists", image], []]);
  const name = first[first.indexOf("--name") + 1] ?? "";
  assert.notEqual(name, second[second.indexOf("--name") + 1]);
  assert.deepEqual(first, [
    "run",
    "--rm",
    ...["--name", name],
    // Ends the container when this program was killed and cannot do it.
    ...["--timeout", "70"],
    ...["--pull", "never"],
    ...["--cpus", "1"],
    ...["--memory", "512m"],
    ...["--memory-swap", "512m"],
    ...["--pids-limit", "256"],
    ...["--network", "none"],
    "--http-proxy=false",
    ...["--cap-drop", "all"],
    ...["--security-opt", "no-new-privileges"],
    "--read-only",
    ...["--volume", "/repo:/repository:ro"],
    ...["--workdir", "/repository"],
    image,
    ...["sh", "-c", 'node --test --test-reporter=spec "$1"; exit $?', "container-test"],
    "tests/a.container.ts",
  ]);
});

test("a file that fails is named, and its output is shown", async () => {
  const { program } = standIn(
    "fails",
    `if (file === "b") { console.log("one\\ntwo"); console.error("three"); process.exit(3); } ${passes}`,
  );
  assert.deepEqual(await run(program, ["a", "b", "c"]), {
    passed: false,
    lines: [
      "ok     a (1 passed, 0 skipped)",
      "FAILED b: exit code 3",
      "       one\n       two\n       three",
      "ok     c (1 passed, 0 skipped)",
      "test:container FAILED: b",
    ],
  });
});

test("a file without tests, or with skipped ones only, fails", async () => {
  const { program } = standIn(
    "empty",
    'if (args[0] === "run") console.log(file === "tests/a.container.ts" ? "✔ tests/a.container.ts (1ms)\\nℹ pass 1" : "ℹ pass 0\\nℹ skipped 1");',
  );
  const { passed, lines } = await run(program, ["tests/a.container.ts", "tests/b.container.ts"]);
  assert.equal(passed, false);
  assert.deepEqual(
    lines.filter((line) => /^\S/u.test(line)),
    [
      "FAILED tests/a.container.ts: no test ran in it",
      "FAILED tests/b.container.ts: no test ran in it",
      "test:container FAILED: tests/a.container.ts, tests/b.container.ts",
    ],
  );
});

test("a file that never ends is stopped at its limit, by the name of its container", async () => {
  // Like podman, `run` ends when its container is removed.
  const { program, calls } = standIn(
    "endless",
    `const mark = ${JSON.stringify(join(folder, "removed"))};
if (args[0] === "rm") appendFileSync(mark, "");
if (args[0] === "run") { console.log("begun"); setInterval(() => { if (require("node:fs").existsSync(mark)) process.exit(137); }, 10); }`,
  );
  const start = performance.now();
  // Long enough for the program to start and to print, also on a busy computer.
  assert.deepEqual(await run(program, ["a"], 1), {
    passed: false,
    lines: ["FAILED a: stopped after 1 seconds", "       begun", "test:container FAILED: a"],
  });
  // It would never end by itself. A busy computer needs longer to start the programs.
  assert.ok(performance.now() - start < 10_000);
  const [, started = [], ...others] = calls();
  assert.deepEqual(others, [["rm", "--force", "--ignore", "--time", "0", started[started.indexOf("--name") + 1]]]);
});

test("no such file passes and says so", async () => {
  const { program } = standIn("none", passes);
  assert.deepEqual(await run(program, []), {
    passed: true,
    lines: ["test:container passed: none, tests/ holds no file that ends in .container.ts"],
  });
});

test("without podman nothing passes", async () => {
  for (const files of [[], ["a"]]) {
    assert.deepEqual(await run(join(folder, "absent"), files), {
      passed: false,
      lines: ["test:container FAILED: cannot start podman. Install it: these tests run in containers."],
    });
  }
});

test("an image that is not there is fetched once, and nothing passes without it", async () => {
  const { program, calls } = standIn("fetch", `if (args[1] === "exists") process.exit(1); ${passes}`);
  assert.equal((await run(program, ["a", "b"])).passed, true);
  assert.deepEqual(calls().slice(0, 2), [
    ["image", "exists", image],
    ["pull", "--quiet", image],
  ]);
  assert.equal(calls().length, 4);

  const offline = standIn("offline", 'if (args[0] !== "run") { console.error("no route"); process.exit(125); }');
  assert.deepEqual(await run(offline.program, ["a"]), {
    passed: false,
    lines: ["       no route", `test:container FAILED: cannot fetch ${image}`],
  });
});
