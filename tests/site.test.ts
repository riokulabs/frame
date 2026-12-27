// Compares the tables of the pages in site/ with the types and the commands, and follows each link between them.
import assert from "node:assert/strict";
import { globSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { blocksOf, does, site } from "./support/site.ts";

const root = join(import.meta.dirname, "..");
const command = join(root, "packages/core/cli/dist/command.js");

/** The first column of the table below a heading. */
function namesUnder(page: string, heading: string): string[] {
  const [, rest = ""] = page.split(`\n## ${heading}\n`);
  const [part = ""] = rest.split("\n## ");
  const rows = part.split("\n").filter((line) => line.startsWith("| `"));
  return rows.flatMap((row) => [...(row.split(" | ")[0] ?? "").matchAll(/`([^`]+)`/gu)].map(([, name = ""]) => name));
}
/** The names of an interface in the types of the package. */
async function propertiesOf(file: string, name: string): Promise<string[]> {
  const text = await readFile(join(root, "packages/core/contracts/dist", file), "utf8");
  const [, body = ""] =
    new RegExp(`interface ${name}\\b[^{]*(?:\\{[^{}]*\\}[^{]*)*?\\{\\n(.*?)\\n\\}`, "su").exec(text) ?? [];
  return [...body.matchAll(/^ {4}(?:readonly )?(\w+)\??[:(<]/gmu)].map(([, property = ""]) => property);
}

test("the tables name every option that there is, and no other", async () => {
  const read = (page: string) => readFile(join(site, page), "utf8");
  const [routes, jobs, ofJob, ofCommand] = await Promise.all(
    ["core/routes.md", "core/jobs.md", "reference/sdk/job.md", "reference/cli/jobs.md"].map(read),
  );
  const same = (one: readonly string[], other: readonly string[]) => {
    assert.ok(other.length > 0);
    assert.deepEqual([...one].sort(), [...other].sort());
  };
  same(namesUnder(routes ?? "", "Options"), await propertiesOf("routes/define-route.d.ts", "RouteCode"));
  const ofCode = await propertiesOf("jobs/define-job.d.ts", "JobCode");
  const ofInput = await propertiesOf("jobs/define-job.d.ts", "JobInput");
  same(namesUnder(jobs ?? "", "Options"), ofCode);
  same(namesUnder(jobs ?? "", "What `run` gets"), [...ofInput, "round", "divide"]);
  same(namesUnder(ofJob ?? "", "JobCode"), ofCode);
  same(namesUnder(ofJob ?? "", "JobInput"), ofInput);
  same(namesUnder(ofJob ?? "", "JobTry"), await propertiesOf("jobs/define-job.d.ts", "JobTry"));
  const [actions, clients, hooks] = await Promise.all(
    ["core/actions.md", "core/clients-and-secrets.md", "core/hooks.md"].map(read),
  );
  const rounding = ["round", "divide"];
  same(namesUnder(actions ?? "", "Options"), await propertiesOf("define-action.d.ts", "ActionCode"));
  const ofContext = await propertiesOf("action-context.d.ts", "ActionContext");
  same(namesUnder(actions ?? "", "What `run` gets"), [...ofContext, ...rounding]);
  same(namesUnder(clients ?? "", "Options"), await propertiesOf("services/define-singleton.d.ts", "SingletonCode"));
  const ofHook = await Promise.all(
    ["OfEach", "BeforeHook"].map((name) => propertiesOf("actions/define-hook.d.ts", name)),
  );
  same(namesUnder(hooks ?? "", "Options"), ofHook.flat());
  for (const name of ["jobs", "jobs retry"]) {
    const help = await does(root, `node '${command}' ${name} --help`);
    const options = [...help.matchAll(/^ {2}(--\w+(?: <value>)?)/gmu)].map(([, option = ""]) => option);
    same(
      namesUnder(ofCommand ?? "", name).filter((option) => option.startsWith("--")),
      options,
    );
  }
});

test("the sidebar has each page once", async () => {
  const text = await readFile(join(site, "sidebar.md"), "utf8");
  const listed = [...text.matchAll(/\]\(\.\/([^)]+)\)/gu)].map(([, page = ""]) => page);
  const pages = globSync("**/*.md", { cwd: site }).filter((page) => !["README.md", "sidebar.md"].includes(page));
  assert.deepEqual(listed.sort(), pages.sort());
});

test("each link leads to a page and a heading that is there", async () => {
  const pages = globSync("**/*.md", { cwd: site });
  const texts = new Map(
    await Promise.all(pages.map(async (page) => [page, await readFile(join(site, page), "utf8")] as const)),
  );
  const anchorsIn = (text: string) =>
    [...text.matchAll(/^#+ (.+)$/gmu)].map(([, heading = ""]) =>
      heading
        .toLowerCase()
        .replaceAll(/[^\w\- ]/gu, "")
        .replaceAll(" ", "-"),
    );
  for (const [page, text] of texts) {
    for (const [, path = "", anchor] of text.matchAll(/\]\((\.[^)#]*|)(?:#([^)]+))?\)/gu)) {
      const target = path === "" ? page : join(dirname(page), path);
      const there = texts.get(target);
      assert.ok(there !== undefined, `${page} leads to ${target}`);
      assert.ok(anchor === undefined || anchorsIn(there).includes(anchor), `${page} leads to ${target}#${anchor}`);
    }
  }
});

test("the pages about the examples show the code that the examples have", async () => {
  const plain = (code: string) => code.replaceAll(/^\s+/gmu, "").trim();
  for (const example of ["invoicing", "tent-rental"]) {
    const shown = (await blocksOf(`examples/${example}.md`)).filter(({ title }) => title !== undefined);
    assert.ok(shown.length > 0);
    for (const { title = "", content } of shown) {
      const file = await readFile(join(root, "examples", example, title), "utf8");
      assert.ok(plain(file).includes(plain(content)), `site/examples/${example}.md shows an older ${title}`);
    }
  }
});
