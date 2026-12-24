// Runs the script of .github/workflows/labels.yml, taken from that file, against a stand-in for GitHub.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { formatProblems, scopesOf, types } from "../commit-format/commit-format.ts";
import { table } from "../imports/import-table.ts";
import { packagesOnDisk } from "../packages.ts";

const root = join(import.meta.dirname, "../../..");
const workflow = readFileSync(join(root, ".github/workflows/labels.yml"), "utf8");
const [around = "", script = "", after] = workflow.split(
  /^ {10}node --input-type=module - <<'SCRIPT'\n|^ {10}SCRIPT\n/mu,
);

const all = ["feature", "bug", "docs", "chore", "area:core", "area:api", "breaking", "ready", "question"];

interface Setup {
  labels?: string[];
  existing?: string[];
  headRepository?: string | null;
}

let runs = 0;

/** Gives the labels of the pull request after one run, and every change that the run asked for. */
async function run(
  context: TestContext,
  title: string,
  { labels = [], existing = all, headRepository = "kite/frame" }: Setup = {},
) {
  const now = new Set(labels);
  const changes: string[] = [];
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  context.mock.method(globalThis, "fetch", async (address: string, options: RequestInit = {}) => {
    const { method = "GET", body } = options;
    const path = decodeURIComponent(address.replace("https://api.example.invalid/repos/kite/frame/", ""));
    const [, name = ""] = /^(?:issues\/7\/)?labels\/(.+)$/u.exec(path) ?? [];
    if (method === "GET" && path === "pulls/7") {
      const repo = headRepository === null ? null : { full_name: headRepository };
      return reply(200, { title, head: { repo }, labels: [...now].map((label) => ({ name: label })) });
    }
    if (method === "GET" && path === `labels/${name}`) {
      return existing.includes(name) ? reply(200, { name }) : reply(404, {});
    }
    changes.push(`${method} ${path}`);
    if (method === "DELETE" && path === `issues/7/labels/${name}`) {
      return now.delete(name) ? reply(200, []) : reply(404, {});
    }
    if (method === "POST" && path === "issues/7/labels") {
      for (const label of JSON.parse(String(body)).labels) {
        now.add(label);
      }
      return reply(200, []);
    }
    return reply(500, {});
  });
  const said: string[] = [];
  context.mock.method(console, "log", (text: string) => said.push(text));
  Object.assign(process.env, {
    GITHUB_API_URL: "https://api.example.invalid",
    GITHUB_REPOSITORY: "kite/frame",
    TOKEN: "none",
    NUMBER: "7",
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
  return { labels: [...now].sort(), changes, said: said.join("\n"), error };
}

const titles: [title: string, labels: string[]][] = [
  ["feat: a thing", ["feature"]],
  ["fix: a thing", ["bug"]],
  ["docs: a thing", ["docs"]],
  ["test: a thing", ["chore"]],
  ["build: a thing", ["chore"]],
  ["ci: a thing", ["chore"]],
  ["refactor: a thing", ["chore"]],
  ["revert: a thing", ["chore"]],
  ["feat(schema): a thing", ["area:core", "feature"]],
  ["docs(specs): a thing", ["docs"]],
  ["feat!: a thing", ["breaking", "feature"]],
  ["fix(data)!: a thing", ["area:core", "breaking", "bug"]],
  ["feat(sdk): a thing", ["feature"]],
  ["fix(edge-rest): a thing", ["bug"]],
  ["feat(auth-better): a thing", ["feature"]],
  ["docs(cli): a thing", ["area:core", "docs"]],
  [`fix: $(touch a) \`touch b\` "c" 'd' \${{ e }}\n::error::f`, ["bug"]],
];

test("each title gives its labels", async (context) => {
  for (const [title, labels] of titles) {
    const result = await run(context, title);
    assert.deepEqual(result.labels, labels, title);
    // GitHub reads a line like "::error::" in the output as a command.
    assert.doesNotMatch(result.said, /^::/mu);
  }
});

test("a title that the format check refuses changes nothing", async (context) => {
  const labels = ["area:api", "breaking", "ready"];
  const refused = ["Add a thing", "chore: a", "constructor: a", "feat(kitchen): a", "feat(): a", "feat:a", "feat: "];
  for (const title of [...refused, `feat: ${"x".repeat(67)}`]) {
    assert.notDeepEqual(formatProblems(title, scopesOf(root), true), [], title);
    const result = await run(context, title, { labels });
    assert.deepEqual(result.changes, [], title);
    assert.match(result.said, /The title does not have the agreed form/);
  }
});

const listIn = (name: string) => {
  const [, list = ""] = new RegExp(`const ${name} = \\[([^\\]]*)\\]`, "u").exec(script) ?? [];
  return [...list.matchAll(/"([^"]+)"/gu)].map(([, entry = ""]) => entry).sort();
};

test("knows every type, scope and package that the format check knows", async (context) => {
  const onDisk = packagesOnDisk(root).filter(({ group }) => group === "core");
  const core = new Set(onDisk.map(({ name }) => name));
  // A package that is coming stands in the import table first, and its pull request needs its scope already.
  const scopes = new Set([...scopesOf(root), ...Object.keys(table)]);
  // Each list of the script as a whole, so that a name too many is noticed too.
  assert.deepEqual(listIn("corePackages"), [...core].sort());
  assert.deepEqual(listIn("otherScopes"), [...scopes].filter((scope) => !core.has(scope)).sort());
  for (const type of types) {
    assert.equal((await run(context, `${type}: a`)).labels.length, 1, type);
  }
  for (const scope of scopes) {
    const expected = core.has(scope) ? ["area:core", "bug"] : ["bug"];
    assert.deepEqual((await run(context, `fix(${scope}): a`)).labels, expected, scope);
  }
});

test("removes only its own labels that no longer fit, and keeps every other one", async (context) => {
  const labels = ["area:api", "area:core", "breaking", "bug", "question", "ready"];
  assert.deepEqual((await run(context, "feat(schema): a", { labels })).labels, [
    "area:core",
    "feature",
    "question",
    "ready",
  ]);
  assert.deepEqual((await run(context, "fix: a", { labels: ["bug", "ready"] })).changes, []);
});

test("fails for a label that does not exist, names it and changes nothing", async (context) => {
  const existing = all.filter((label) => label !== "breaking");
  const { changes, error } = await run(context, "feat!: a", { labels: ["bug"], existing });
  assert.match(error, /The label "breaking" does not exist\. Create it/);
  assert.deepEqual(changes, []);
});

test("says that a pull request from a fork gets no labels, and does not fail", async (context) => {
  for (const headRepository of ["someone/frame", null]) {
    const { changes, said, error } = await run(context, "feat: a", { headRepository });
    assert.equal(error, "");
    assert.deepEqual(changes, []);
    assert.match(said, /from a fork/);
  }
});

// Anyone who changes this file must see that it is the only one with a right to write.
test("the workflow has this event, these rights and nothing beside the script", () => {
  assert.equal(after, "");
  assert.doesNotMatch(script, /\$\{\{/);
  assert.equal(
    around.replace(/^ *#.*\n/gmu, ""),
    `name: Labels

on:
  pull_request:
    types: [opened, edited]

permissions: {}

concurrency:
  group: labels-\${{ github.event.pull_request.number }}
  cancel-in-progress: false

jobs:
  labels:
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    permissions:
      pull-requests: write
    steps:
      - name: Set the labels
        env:
          TOKEN: \${{ github.token }}
          NUMBER: \${{ github.event.pull_request.number }}
        run: |
`,
    "Read the comments in .github/workflows/labels.yml before you change its event or its rights.",
  );
});
