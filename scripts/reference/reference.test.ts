import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { listsIn } from "./from-code.ts";
import { type Lists, makePages, readText, type Texts } from "./pages.ts";
import { oldPages, pagesFolder } from "./reference.ts";

const root = join(import.meta.dirname, "../..");

const lists: Lists = {
  settings: [{ name: "port", cells: ["`APP__CORE__PORT`", "1 to 65535", "3000"] }],
  commands: [
    {
      ...{ name: "jobs", about: ["List the jobs", "It runs no code."], usage: "npx fw-dev jobs [options]" },
      options: [{ name: "--json", cells: ["no", "Give the answer as JSON"] }],
    },
    { name: "jobs retry", about: ["Start one again"], usage: "npx fw-dev jobs retry [<id>] [options]", options: [] },
  ],
  events: [{ name: "job.failed", cells: ["error", "`id`"] }],
  types: [{ name: "string", cells: ["", "`max`"] }],
};
const texts: Texts = {
  settings: "# Settings\n\nAll of them.\n\n---\n\n## port\nThe port at which\nthe app listens.\n",
  commands: "# Commands\n\n## With all\n\nText.\n\n---\n\n## jobs\n\nAn example.\n",
  events: "# Log events\n\n---\n\n## job.failed\nIt has failed.\n",
  types: "# Types\n\n---\n\n## string\nA short text.\n",
};

test("a page has each entry of the code with the words that people wrote", () => {
  const { pages, problems } = makePages(lists, texts);
  assert.deepEqual(problems, []);
  assert.deepEqual([...pages.keys()], ["settings.md", "log-events.md", "field-types.md", "cli/all.md", "cli/jobs.md"]);
  assert.match(
    pages.get("settings.md") ?? "",
    /^\| `port` {2}\| `APP__CORE__PORT` \| 1 to 65535 \| 3000 {4}\| The port at which the app listens\. \|$/mu,
  );
  const jobs = pages.get("cli/jobs.md") ?? "";
  assert.match(jobs, /## jobs\n\nList the jobs\.\n.*An example\.\n\n## jobs retry\n\nStart one again\./su);
  assert.match(pages.get("cli/all.md") ?? "", /## With all\n.*\[`fw-dev jobs retry`\]\(\.\/jobs\.md\)/su);
});

test("an entry of the code without words is a problem, and a command describes itself", () => {
  const more = { ...lists, settings: [...lists.settings, { name: "host", cells: ["", "", ""] }] };
  assert.deepEqual(makePages(more, texts).problems, [
    'The setting host has no description. Write one in scripts/reference/texts/settings.md, below a line "## host".',
  ]);
});

test("words for something that the code does not have are a problem", () => {
  const { problems } = makePages(lists, { ...texts, commands: `${texts.commands}\n## job\n\nOld.\n` });
  assert.deepEqual(problems, [
    "scripts/reference/texts/commands.md describes job, and the code has no such command. Give it the new name, or take it out.",
  ]);
});

for (const words of ["See RFC 30.", "By rule 12.", "S-107 says so.", "Since FR-42."]) {
  test(`words that no reader knows are a problem: ${words}`, () => {
    const { problems } = makePages(lists, { ...texts, types: `# Types\n\n---\n\n## string\n${words}\n` });
    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /^site\/reference\/field-types\.md:7 says "/u);
  });
}

test("a page that somebody has changed, and one that is missing, are problems", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "reference-"));
  t.after(() => rmSync(folder, { recursive: true }));
  cpSync(join(root, pagesFolder), join(folder, pagesFolder), { recursive: true });
  const { pages } = makePages(lists, texts);
  const [[, settings = ""] = []] = pages;
  writeFileSync(join(folder, pagesFolder, "settings.md"), settings);
  const only = new Map([
    ["settings.md", settings],
    ["none.md", "x"],
  ]);
  assert.deepEqual(oldPages(folder, only), [
    "site/reference/none.md is not what the code says. Write it anew: node --run reference",
  ]);
  writeFileSync(join(folder, pagesFolder, "settings.md"), `${settings}Changed by hand.\n`);
  assert.equal(oldPages(folder, only).length, 2);
});

test("the lists come from the code, with their values as Markdown", async () => {
  const { settings, commands, events, types } = await listsIn(root);
  const cellsOf = (all: Lists["settings"], name: string) => all.find((one) => one.name === name)?.cells;
  assert.deepEqual(cellsOf(settings, "port"), ["`APP__CORE__PORT`", "1 to 65535", "3000"]);
  assert.match(cellsOf(settings, "workspaceHost")?.[1] ?? "", /^`\*\.` and the name of a host/u);
  assert.deepEqual(cellsOf(settings, "appKey"), ["`APP__CORE__APP_KEY`", "a secret", "none"]);
  assert.equal(commands.find(({ name }) => name === "jobs retry")?.usage, "npx fw-dev jobs retry [<id>] [options]");
  assert.deepEqual(cellsOf(events, "job.failed"), ["error", "`id`; `try`"]);
  assert.deepEqual(cellsOf(types, "decimal"), ["`precision`, `scale`", "`unique`"]);
  assert.equal(cellsOf(types, "json"), undefined); // Planned, and refused today.
});

test("a text without the line that ends its beginning describes nothing", () => {
  assert.equal(readText("# Settings\n\n## port\nThe port.\n").byName.size, 0);
});
