import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { areas, forms, kinds, labelsFrom, missingIn, waitsFor } from "./forms.ts";
import { asCode, partsOf } from "./parts.ts";
import { bug, inForm, task } from "./support/texts.ts";

const github = join(import.meta.dirname, "../../.github");
const templates = join(github, "ISSUE_TEMPLATE");
const labels = [...readFileSync(join(github, "labels.yml"), "utf8").matchAll(/^- name: "(.+)"$/gmu)].map(
  ([, name]) => name,
);

/** The fields of a form: each heading, whether it is needed, and the answers that somebody can choose. */
const fieldsIn = (text: string) =>
  text
    .split(/^ {2}- type: /mu)
    .slice(1)
    .filter((field) => !field.startsWith("markdown"))
    .map((field) => ({
      heading: /^ {6}label: (.+)$/mu.exec(field)?.[1] ?? assert.fail(field),
      isNeeded: /^ {6}required: true$/mu.test(field) || field.startsWith("checkboxes"),
      options: [...field.matchAll(/^ {8}- "(.+)"$/gmu)].map(([, option = ""]) => option),
    }));

test("the script asks for what the forms ask for, and knows each answer that gives a label", () => {
  const files = readdirSync(templates).filter((file) => file !== "config.yml");
  const inFiles = files.map((file) => {
    const text = readFileSync(join(templates, file), "utf8");
    const fields = fieldsIn(text);
    const parts = fields.find(({ heading }) => heading === "Which part")?.options ?? [];
    for (const part of parts.filter((one) => one !== "I do not know")) {
      assert.ok(labels.includes(areas[part]), `${file}: ${part}`);
    }
    const headings = (isNeeded: boolean) => fields.filter((one) => one.isNeeded === isNeeded).map((one) => one.heading);
    return [/^labels: \[(.+)\]$/mu.exec(text)?.[1], headings(true).sort(), headings(false).sort()];
  });
  const inScript = Object.entries(forms).map(([label, one]) => [label, one.needed.toSorted(), one.optional.toSorted()]);
  assert.deepEqual(inFiles.sort(), inScript.sort());
  const text = readFileSync(join(templates, "task.yml"), "utf8");
  const kind = fieldsIn(text)
    .find(({ heading }) => heading === "Kind")
    ?.options.map((one) => one.toLowerCase());
  assert.deepEqual(kind?.sort(), kinds.toSorted());
  assert.ok(kinds.every((one) => labels.includes(one)));
  assert.match(readFileSync(join(templates, "bug.yml"), "utf8"), /^ {8}- "Yes, in an earlier version"$/mu);
});

test("a form that is filled in misses nothing, and each needed part alone is noticed", () => {
  assert.deepEqual([missingIn(inForm(bug)), missingIn(inForm(task))], [[], []]);
  for (const heading of ["What happens", "Which part", "Version", "System"]) {
    assert.deepEqual(missingIn(inForm({ ...bug, [heading]: "" })), [heading]);
    assert.deepEqual(missingIn(inForm({ ...bug, [heading]: "<!-- later -->" })), [heading]);
  }
  assert.deepEqual(missingIn(inForm({ ...bug, "Before you send it": "- [x] One\n- [ ] Two" })), ["Before you send it"]);
  const { Result: _, ...rest } = task;
  assert.deepEqual(missingIn(inForm(rest)), ["Result"]);
  for (const text of [null, "", "It does not work!!", "### Something\n\nelse"]) {
    assert.equal(missingIn(text), "no form");
  }
});

test("an answer may have headings and bold lines of its own, and a block of code that is never closed", () => {
  for (const answer of [
    "**Steps**\n\n1. Start the app",
    "### On PostgreSQL\n\nIt stops.",
    "**Version**\n\nIt stops.",
    "```\nnode run.ts",
  ]) {
    for (const heading of ["What happens", "The shortest way to see it"]) {
      assert.deepEqual(missingIn(inForm({ ...bug, [heading]: answer })), [], answer);
    }
  }
  assert.deepEqual(waitsFor("### Waits for\n\n#12\n\n### Seen in\n\n#50"), [12]);
});

test("the answers give the kind, the area and regression", () => {
  assert.deepEqual(labelsFrom(inForm(bug)), ["bug", "area:http"]);
  assert.deepEqual(labelsFrom(inForm({ ...bug, "Which part": "I do not know" })), ["bug"]);
  assert.deepEqual(labelsFrom(inForm({ ...bug, "Did it work before": "Yes, in an earlier version" })), [
    ...["bug", "area:http", "regression"],
  ]);
  assert.deepEqual(labelsFrom(inForm(task)), ["performance", "area:ci"]);
  assert.deepEqual(labelsFrom(inForm({ "Which page": "a.md", "What is wrong or missing": "x" })), [
    "docs",
    "area:docs",
  ]);
  // Names that every object has are no answers.
  assert.deepEqual(labelsFrom(inForm({ ...task, Kind: "constructor", "Which part": "__proto__" })), ["chore"]);
  assert.deepEqual(labelsFrom("Which part: Command line"), []);
});

test("what an issue waits for stands below the heading, or on a line of an older issue", () => {
  assert.deepEqual(waitsFor(inForm({ ...task, "Waits for": "#12, #34 and #12" })), [12, 34]);
  assert.deepEqual(waitsFor("**Result**\n\nA thing\n\n**Waits for**\n\n#7"), [7]);
  assert.deepEqual(waitsFor("Something\n\nWaits for: #7, #8\n\nNot #9"), [7, 8]);
  assert.deepEqual(waitsFor("### Waits for\n\nkite/frame#3, https://example.org/#4, a#5, #0, #x, #6b"), []);
  assert.deepEqual(waitsFor("### Result\n\nLike #9\n\n### Waits for\n\nNothing"), []);
});

test("(S) a hostile text is only text", () => {
  const known = new Set(["A", "B"]);
  // A comment that never ends hides the rest on GitHub too.
  assert.deepEqual([...partsOf("### A\n\n1<!-- \n### B\n\n2", known)], [["A", "1"]]);
  assert.deepEqual([...partsOf("### A\r\n~~~\r\n### B\r\n~~~\r\n### A\r\nagain", known)], [["A", "~~~\n### B\n~~~"]]);
  assert.equal(asCode("`@kite/team` <img src=x>\n::error::y"), "`@kite/team  <img src=x> ::error::y`");
  const long = `${"#".repeat(50_000)} ${"<!--".repeat(50_000)} ${"#1 ".repeat(50_000)}`;
  const began = performance.now();
  assert.deepEqual([missingIn(long), waitsFor(long)], ["no form", []]);
  for (const lines of ["\n".repeat(60_000), "-\n".repeat(30_000), "-".repeat(60_000), "Waits for".repeat(7000)]) {
    assert.deepEqual([waitsFor(lines), waitsFor(`### Result\n${lines}x`)], [[], []]);
  }
  assert.ok(performance.now() - began < 1000, "a long text takes too much time");
});
