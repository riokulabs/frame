// Runs the script of .github/workflows/reviews.yml, taken from that file, against a stand-in for GitHub.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";

const workflows = join(import.meta.dirname, "../../../.github/workflows");
const [around = "", script = "", after] = readFileSync(join(workflows, "reviews.yml"), "utf8").split(
  /^ {10}node --input-type=module - <<'SCRIPT'\n|^ {10}SCRIPT\n/mu,
);

const base = "a".repeat(40);
const queued = "b".repeat(40);
const latest = "c".repeat(40);
const older = "d".repeat(40);
const branch = `refs/heads/gh-readonly-queue/main/pr-7-${base}`;

interface Status {
  context: string;
  state: string;
  creator: { type: string } | null;
}
const status = (name: string, state = "success", type = "User"): Status => ({
  ...{ context: `review/${name}`, state },
  creator: { type },
});
const reviews = ["code", "qa", "security"];
const allGreen = reviews.map((name) => status(name));

interface Setup {
  review?: string;
  ref?: string;
  /** By the commit, the newest first, as GitHub gives them. */
  statuses?: Record<string, Status[]>;
  parents?: string[];
  pull?: { state?: string; base?: { ref: string }; head?: { sha: string } };
  /** In place of the answer for this path. */
  instead?: [path: string, answer: () => Promise<Response>];
}

const paths = { commit: `git/commits/${queued}`, pull: "pulls/7", statuses: `commits/${latest}/statuses` };
let runs = 0;

/** Gives why the job is red, or "" when it is green. */
async function run(context: TestContext, setup: Setup = {}) {
  const { review = "code", ref = branch, statuses = { [latest]: allGreen }, parents = [base], pull, instead } = setup;
  const asked: string[] = [];
  const reply = (body: unknown) => new Response(JSON.stringify(body));
  context.mock.method(globalThis, "fetch", async (address: string, options: RequestInit = {}) => {
    const url = new URL(address);
    const path = url.pathname.replace("/repos/kite/frame/", "");
    asked.push(path);
    assert.equal(options.method ?? "GET", "GET");
    assert.ok(options.signal, "a request without an end");
    if (path === instead?.[0]) {
      return instead[1]();
    }
    if (path === paths.commit) {
      return reply({ parents: parents.map((sha) => ({ sha })) });
    }
    if (path === paths.pull) {
      return reply({ state: "open", base: { ref: "main" }, head: { sha: latest }, ...pull });
    }
    const [, commit = ""] = /^commits\/(.{40})\/statuses$/u.exec(path) ?? [];
    const size = Number(url.searchParams.get("per_page") ?? 30);
    const page = Number(url.searchParams.get("page") ?? 1);
    // A job with the name of a review is green here. Whoever asks for jobs gets it.
    return commit === ""
      ? reply({ check_runs: reviews.map((name) => ({ name: `review/${name}`, conclusion: "success" })) })
      : reply((statuses[commit] ?? []).slice((page - 1) * size, page * size));
  });
  const said: string[] = [];
  context.mock.method(console, "log", (text: string) => said.push(text));
  Object.assign(process.env, {
    ...{ GITHUB_API_URL: "https://api.example.invalid", GITHUB_REPOSITORY: "kite/frame", TOKEN: "none" },
    ...{ REVIEW: `review/${review}`, HEAD_REF: ref, HEAD_SHA: queued },
  });
  runs += 1; // Another address each time, or Node.js would not run it again.
  let error = "";
  try {
    await import(`data:text/javascript,${encodeURIComponent(`${script}\n// ${runs}`)}`);
  } catch (thrown) {
    error = String(thrown);
  } finally {
    context.mock.restoreAll();
  }
  return { error, asked, said: said.join("\n") };
}

test("green when a person's newest status on the latest commit of the pull request is success", async (context) => {
  for (const review of reviews) {
    const { error, said } = await run(context, { review });
    assert.equal(error, "", review);
    assert.equal(said, `review/${review} is green on ${latest}, the latest commit of pull request 7.`);
  }
});

test("each job is red for its own review, and for no other", async (context) => {
  for (const absent of reviews) {
    const statuses = { [latest]: allGreen.filter(({ context: name }) => name !== `review/${absent}`) };
    for (const review of reviews) {
      const { error } = await run(context, { review, statuses });
      assert.equal(error.includes(`review/${absent} has no status`), review === absent, `${absent}, ${review}`);
      assert.equal(error === "", review !== absent);
    }
  }
});

test("the newest status counts, and only success is green", async (context) => {
  const others = Array.from({ length: 100 }, () => status("qa"));
  const cases: [statuses: Status[], error: RegExp | undefined][] = [
    ...["pending", "failure", "error", "SUCCESS"].map((state): [Status[], RegExp] => [
      [status("code", state), status("code")],
      /review\/code is not green/,
    ]),
    [[status("code"), status("code", "failure")], undefined],
    [[...others, status("code")], undefined],
    [[...others, status("code", "failure"), status("code")], /review\/code is not green/],
    [others, /review\/code has no status/],
  ];
  for (const [index, [statuses, expected]] of cases.entries()) {
    const { error } = await run(context, { statuses: { [latest]: statuses } });
    expected === undefined ? assert.equal(error, "", String(index)) : assert.match(error, expected, String(index));
  }
});

test("a new commit without reviews is red, whatever the one before it had", async (context) => {
  const { error } = await run(context, { statuses: { [older]: allGreen } });
  assert.match(error, new RegExp(`review/code has no status on ${latest}`));
});

test("a job of that name counts for nothing, and neither does a status that no person wrote", async (context) => {
  const { error, asked } = await run(context, { statuses: {} });
  assert.match(error, /has no status/);
  assert.deepEqual(asked, [paths.commit, paths.pull, paths.statuses]);
  for (const creator of [{ type: "Bot" }, { type: "Organization" }, null]) {
    const statuses = { [latest]: [{ ...status("code"), creator }, status("code")] };
    assert.match((await run(context, { statuses })).error, /was not written by a person/);
  }
});

test("a branch that is not one of the queue for main is red, asks nothing and is not repeated", async (context) => {
  const refs = [
    "",
    "refs/heads/main",
    `refs/heads/gh-readonly-queue/release/pr-7-${base}`,
    `refs/heads/gh-readonly-queue/main/pr-0-${base}`,
    `refs/heads/gh-readonly-queue/main/pr-7-${base.slice(1)}`,
    `x${branch}`,
    `${branch}\n`,
    `${branch}\n::error::marker`,
    `refs/heads/gh-readonly-queue/main/pr-$(touch marker)-${base}`,
    `refs/heads/gh-readonly-queue/main/pr-7'"\`marker\`-${base}`,
    `refs/heads/gh-readonly-queue/main/pr-../../marker-${base}`,
  ];
  for (const ref of refs) {
    const { error, asked, said } = await run(context, { ref });
    assert.match(error, /The branch of this run does not name one pull request/, ref);
    assert.deepEqual(asked, []);
    assert.doesNotMatch(error + said, /marker/);
  }
});

test("more than one pull request in the commit, or another way to merge, is red", async (context) => {
  for (const parents of [[], [older], [base, latest], [latest, base]]) {
    assert.match((await run(context, { parents })).error, /is not one commit on/, parents.join());
  }
});

test("a pull request that is closed or goes elsewhere is red", async (context) => {
  for (const pull of [{ state: "closed" }, { base: { ref: "release" } }]) {
    assert.match((await run(context, { pull })).error, /is not open for main/);
  }
  const { error } = await run(context, { pull: { head: { sha: "../marker" } } });
  assert.match(error, /does not say what the latest commit of pull request 7 is/);
});

test("an answer that cannot be used is red, for each question", async (context) => {
  let path = "";
  const answers: (() => Promise<Response>)[] = [
    async () => new Response("{}", { status: 404 }),
    // What would be right for each of the three questions, if it had not failed.
    async () => {
      const right = { parents: [{ sha: base }], state: "open", base: { ref: "main" }, head: { sha: latest } };
      return new Response(JSON.stringify(path === paths.statuses ? allGreen : right), { status: 500 });
    },
    async () => new Response("::error::marker"),
    async () => new Response(""),
    async () => new Response("null"),
    async () => new Response("{}"),
    async () => new Response('[{"context":"review/code"}, null]'),
    () => Promise.reject(new TypeError("marker")),
  ];
  for (path of Object.values(paths)) {
    for (const [index, answer] of answers.entries()) {
      const { error, said } = await run(context, { instead: [path, answer] });
      // One of the script's own, which says what is wrong.
      assert.match(error, /^Error: /, `${path}, ${index}`);
      assert.doesNotMatch(error + said, /marker/);
    }
  }
});

test("GitHub has 30 seconds for all answers together", async (context) => {
  const limits: number[] = [];
  const { timeout } = AbortSignal;
  AbortSignal.timeout = (ms) => {
    limits.push(ms);
    return AbortSignal.abort();
  };
  try {
    assert.equal((await run(context)).error, "");
  } finally {
    AbortSignal.timeout = timeout;
  }
  assert.deepEqual(limits, [30_000]);
});

const withoutComments = (text: string) => text.replace(/^ *#.*\n/gmu, "");

// Anyone who changes this file must see what the three reviews depend on.
test("the workflow starts for the queue alone, may only read, and has nothing beside the script", () => {
  assert.equal(after, "");
  assert.doesNotMatch(script, /\$\{\{/);
  assert.equal(
    withoutComments(around),
    `name: Reviews

on:
  merge_group:
    types: [checks_requested]

permissions: {}

jobs:
  review:
    name: review/\${{ matrix.review }}
    strategy:
      fail-fast: false
      matrix:
        review: [code, qa, security]
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    permissions:
      contents: read
      pull-requests: read
      statuses: read
    steps:
      - name: Read the review of the pull request
        env:
          TOKEN: \${{ github.token }}
          REVIEW: review/\${{ matrix.review }}
          HEAD_REF: \${{ github.event.merge_group.head_ref }}
          HEAD_SHA: \${{ github.event.merge_group.head_sha }}
        run: |
`,
    "Read the comments in .github/workflows/reviews.yml before you change its event, its names or its rights.",
  );
});

test("the check runs for each pull request and for the queue, each time on the commit itself", () => {
  const ci = withoutComments(readFileSync(join(workflows, "ci.yml"), "utf8"));
  assert.equal(
    ci.slice(0, ci.indexOf("      - uses: actions/setup-node")),
    `name: CI

on:
  pull_request:
    types: [opened, synchronize, reopened]
  merge_group:
    types: [checks_requested]

permissions:
  contents: read

jobs:
  code:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          ref: \${{ github.event.pull_request.head.sha || github.sha }}
          fetch-depth: 0
          persist-credentials: false
`,
  );
  assert.doesNotMatch(ci, /review\//);
});

test("the check is green only when every part of it passed", () => {
  const ci = withoutComments(readFileSync(join(workflows, "ci.yml"), "utf8"));
  const [parts = "", last] = ci.split(/^(?= {2}check:$)/mu);
  assert.equal(
    last,
    `  check:
    needs: [code, tests, containers, servers, databases]
    if: always()
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    steps:
      - name: Check that every part passed
        env:
          RESULTS: \${{ join(needs.*.result, ' ') }}
        run: echo "$RESULTS" && test "$RESULTS" = "success success success success success"
`,
  );
  const proof = `      - name: Install
        run: npx --yes pnpm@12.29.0 install --frozen-lockfile
      - name: Check
        env:
          TESTS_BESIDE: "true"
        run: node --run check
      - name: Check that a failure fails the check
        env:
          COMPARED_WITH: \${{ github.event.pull_request.base.sha || github.event.merge_group.base_sha }}
          ONLY_AFFECTED: \${{ github.event_name == 'pull_request' }}
        run: node --run test:check

  tests:
`;
  assert.equal(parts.split(proof).length, 2);
  const jobs = parts.slice(parts.indexOf("\njobs:\n")).match(/^ {2}[\w-]+(?=:)/gmu);
  assert.deepEqual(jobs, ["  code", "  tests", "  containers", "  servers", "  databases"]);
  const strategy = `  databases:
    strategy:
      fail-fast: false
      matrix:
        part: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
`;
  const strategyOfTests = strategy
    .replace("databases", "tests")
    .replace("[1, 2, 3, 4, 5, 6, 7, 8, 9, 10]", "[1, 2, 3]");
  assert.deepEqual([parts.split(strategy).length, parts.split(strategyOfTests).length], [2, 2]);
  assert.equal(parts.match(/strategy|matrix:/gu)?.length, 4);
  const tests = `      - name: Run a part of the tests
        env:
          TEST_PART: \${{ matrix.part }}/3
        run: node --run test:part

  containers:
`;
  assert.equal(parts.split(tests).length, 2);
  const databases = `
      - name: Build
        run: node --run build
      - name: Run the tests that need a database
        env:
          COMPARED_WITH: \${{ github.event.pull_request.base.sha || github.event.merge_group.base_sha }}
          ONLY_AFFECTED: \${{ github.event_name == 'pull_request' }}
          DATABASE_PART: \${{ matrix.part }}/10
        run: node --run test:db

`;
  assert.equal(parts.split("install --frozen-lockfile").at(-1), databases);
  // Each looks at the same commit, and at the age of the packages before it installs them.
  const install = / {8}run: npx --yes pnpm@[\d.]+ install --frozen-lockfile\n/u;
  const begins = parts
    .replace(strategy, "  databases:\n")
    .replace(strategyOfTests, "  tests:\n")
    .split(/^ {2}[\w-]+:\n(?= {4}runs-on:)/mu)
    .slice(1)
    .map((part) => part.split(install, 1)[0]);
  assert.equal(new Set(begins).size, 1);
  assert.match(
    begins[0] ?? "",
    /ref: \$\{\{ github\.event\.pull_request\.head\.sha \|\| github\.sha \}\}\n[\s\S]+package-age\.ts\n {6}- name: Install\n$/u,
  );
  // A step that is skipped, or may fail, would leave its part green.
  assert.doesNotMatch(parts, /^ *(?:- )?["']?(?:if|continue-on-error)["']? *:/mu);
});
