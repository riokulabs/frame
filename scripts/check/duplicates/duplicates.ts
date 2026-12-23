// Refuses copied code. jscpd finds the copies, with the settings in .jscpd.json. There, "minLines" is one less than the
// limit of 8 lines, because jscpd reports only copies that are longer than it.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { readFiles, repositoryFiles } from "../files.ts";
import { packagesOnDisk } from "../packages.ts";
import type { Result } from "../result.ts";
import { isCode } from "../source.ts";

const maximumPercentage = 2;
const acceptedPlace = "scripts/check/duplicates/accepted-copies.json";
const tool = join(import.meta.dirname, "../../../node_modules/.bin/jscpd");

interface Place {
  name: string;
  start: number;
  end: number;
}

export interface Report {
  duplicates: { firstFile: Place; secondFile: Place; fragment: string; lines: number; tokens: number }[];
  statistics: { total: { percentage: number; sources: number } };
}

interface Accepted {
  files: string[];
  code: string;
  reason: string;
}

/** Stands for the copied code, whatever its indentation. */
const codeId = (fragment: string) =>
  createHash("sha256").update(fragment.replace(/\s+/gu, " ").trim()).digest("hex").slice(0, 16);

const keyOf = ({ files, code }: Pick<Accepted, "files" | "code">) => JSON.stringify([...files].sort().concat(code));

export function judge({ duplicates, statistics }: Report, accepted: Accepted[]): string[] {
  const problems = accepted
    .filter(({ reason }) => typeof reason !== "string" || reason.trim() === "")
    .map(({ code }) => `${acceptedPlace}: the entry with the code "${code}" needs a "reason" (duplicate code rule).`);
  // Each entry accepts one copy, so the same code copied once more is a new copy.
  const left = accepted.map(keyOf);
  for (const { firstFile, secondFile, fragment, lines, tokens } of duplicates) {
    const entry = { files: [firstFile.name, secondFile.name], code: codeId(fragment) };
    const index = left.indexOf(keyOf(entry));
    if (index !== -1) {
      left.splice(index, 1);
      continue;
    }
    const [first, second] = [firstFile, secondFile].map(({ name, start, end }) => `${name}:${start}-${end}`);
    problems.push(
      `${first} and ${second}: the same code twice, ${lines} lines and ${tokens} tokens (duplicate code rule). ` +
        "Keep it in one place and use it from both. If it must stay, add this with your reason to " +
        `${acceptedPlace}: ${JSON.stringify({ ...entry, reason: "" })}`,
    );
  }
  for (const entry of left) {
    problems.push(
      `${acceptedPlace}: the entry ${entry} matches no copy (duplicate code rule). Remove the entry, or it would accept ` +
        "the copy without a new reason if it comes back.",
    );
  }
  const { percentage } = statistics.total;
  if (percentage > maximumPercentage) {
    problems.push(
      `${percentage.toFixed(2)} percent of all code is copied, accepted copies included. The limit is ` +
        `${maximumPercentage} percent (total duplication rule). Remove copies, for example accepted ones in ${acceptedPlace}.`,
    );
  }
  return problems;
}

/**
 * What jscpd passes over: tests and generated files. "./" ties a pattern to the root. Without it, a folder of that name
 * anywhere would be left out. "*" also matches "/", so each package gets a pattern of its own.
 */
const passedOver = (folder: string) => [
  "**/*.test.ts",
  "**/*.generated.ts",
  "./tests/**",
  ...packagesOnDisk(folder).map((item) => `./${item.folder}/test/**`),
];

export function checkDuplicates(folder: string): Result {
  const files = repositoryFiles(folder);
  // jscpd leaves out what stands between two such comments, and nobody would have to say why.
  const hidden = Object.entries(readFiles(folder, files.filter(isCode))).flatMap(([file, text]) =>
    text
      .split("\n")
      .flatMap((line, index) =>
        /jscpd:\s*ignore/iu.test(line)
          ? [`${file}:${index + 1}: remove this comment (duplicate code rule). A copy is accepted in ${acceptedPlace}.`]
          : [],
      ),
  );
  // jscpd also leaves out what a file with this name lists, in any folder, and has no option against it.
  hidden.push(
    ...files
      .filter((file) => basename(file) === ".ignore")
      .map((file) => `${file}: remove this file (duplicate code rule). It hides copies from the search.`),
  );
  const output = mkdtempSync(join(tmpdir(), "duplicates-"));
  try {
    const { status, error, stdout, stderr } = spawnSync(
      tool,
      [
        "--config",
        ".jscpd.json",
        "--ignore",
        passedOver(folder).join(","),
        "--reporters",
        "json",
        "--output",
        output,
        ".",
      ],
      { cwd: folder, encoding: "utf8" },
    );
    if (status !== 0) {
      const reason = error?.message ?? `${stdout}${stderr}`.trim();
      return { problems: [`cannot run jscpd: ${reason}. Run the install command from the README.`], note: "" };
    }
    const report: Report = JSON.parse(readFileSync(join(output, "jscpd-report.json"), "utf8"));
    const { percentage, sources } = report.statistics.total;
    if (sources === 0) {
      return { problems: ["jscpd read no code. Look at .jscpd.json."], note: "" };
    }
    const accepted: Accepted[] = JSON.parse(readFileSync(join(folder, acceptedPlace), "utf8"));
    return {
      problems: [...hidden, ...judge(report, accepted)],
      note: `${percentage.toFixed(2)} percent copied, ${accepted.length} copies accepted`,
    };
  } finally {
    rmSync(output, { recursive: true });
  }
}
