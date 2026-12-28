// Finishes the plan of an app, and finds an app without a finished migration (RFC 18 rules 1, 23 to 27 and 30).
import { safeValue } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import { isHalfFinished } from "./code-files.ts";
import type { ChangeRef } from "./compare.ts";
import { differenceSince } from "./difference.ts";
import { readHistory } from "./history.ts";
import { findOpen } from "./losses.ts";
import {
  type FinishedMigration,
  type History,
  hashOfMigration,
  type MigrationProblem,
  type Outcome,
} from "./migration.ts";
import {
  type CodeAnswers,
  type CodeRecorded,
  type DescribeCode,
  hashOfCode,
  recordCode,
  type WorkedOutBy,
} from "./record-code.ts";
import { codeFor, removeUnfinished, renameCode, unfinishedName, writeMigration } from "./write.ts";

const slugForm = /^[a-z0-9-]{1,40}$/;
const pathOf = (name: string) => `migrations/${name}.json`;
const nextPath = pathOf(unfinishedName);
const nextCodePath = `migrations/${unfinishedName}.ts`;

export interface FinishOptions {
  /** Not needed if only the code of finished migrations is corrected. */
  readonly slug?: string;
  /** A yes for what code takes from a personal field. The plan has all others. */
  readonly confirm?: readonly ChangeRef[];
}
/** Paths from the folder of the app. */
export interface MigrationFinished {
  /** Absent if there was no plan, and only code was corrected. */
  readonly file?: string;
  /** The finished files that say something else of their code now. */
  readonly corrected?: readonly string[];
  /** What the code of these migrations works out, if any has code. */
  readonly workedOut?: readonly WorkedOutBy[];
}

/** `describe` loads the code of a migration, if one has any. Throws for a wrong slug, or if it cannot write. */
export async function finishMigration(
  folder: string,
  { slug, confirm = [] }: FinishOptions,
  describe: DescribeCode = cannotLoad,
): Promise<Outcome<MigrationFinished>> {
  if (slug !== undefined && !slugForm.test(slug)) {
    throw new RangeError(
      `A slug has 1 to 40 small letters, digits and hyphens. This one does not: ${safeValue(slug)}.`,
    );
  }
  const read = await readHistory(folder, { mayCorrect: true });
  if (!read.ok) {
    return read;
  }
  // Everything is looked at before anything is written: the names of who sees more by a correction would be lost with a plan that is refused.
  const { history } = read;
  const corrections = await correctionsOf(history.finished, confirm, describe);
  if (!corrections.ok) {
    return corrections;
  }
  const { corrected } = corrections;
  const ofPlan =
    history.next === undefined && corrected.length > 0
      ? nothingMore
      : await planToFinish(folder, history, { slug, confirm }, describe);
  if (!ofPlan.ok) {
    return ofPlan;
  }
  for (const { name, migration } of corrected) {
    await writeMigration(folder, name, migration);
  }
  await ofPlan.write();
  const workedOut = [...corrections.workedOut, ...ofPlan.workedOut];
  return {
    ok: true,
    ...(ofPlan.file !== undefined && { file: ofPlan.file }),
    ...(corrected.length > 0 && { corrected: corrected.map(({ name }) => pathOf(name)) }),
    ...(workedOut.length > 0 && { workedOut }),
  };
}

/** What is left to write once nothing can be refused any more. */
interface ReadyToWrite {
  readonly file?: string;
  readonly workedOut: readonly WorkedOutBy[];
  readonly write: () => Promise<void>;
}
const nothingMore = { ok: true, file: undefined, workedOut: [], write: async () => {} } as const;

async function planToFinish(
  folder: string,
  { finished, next, nextCode }: History,
  { slug, confirm }: { readonly slug: string | undefined; readonly confirm: readonly ChangeRef[] },
  describe: DescribeCode,
): Promise<Outcome<ReadyToWrite>> {
  if (next === undefined) {
    const message = "There is no unfinished migration.";
    return failed({ code: "migration.missing", message, where: [{ file: nextPath }], fix: "Plan one first." });
  }
  const last = finished.at(-1);
  const hash = hashOfMigration(next);
  if (last !== undefined && last.migration.hash === hash) {
    return endAsBefore(folder, last, finished.at(-2), nextCode, describe);
  }
  const problems = next.after === (last?.migration.hash ?? null) ? findOpen(next) : [wrongStart(last)];
  if (problems.length > 0) {
    return failed(...problems);
  }
  if (slug === undefined) {
    throw new RangeError("A migration needs a name to be finished.");
  }
  const name = freeName(slug, new Set(finished.map((one) => one.name)));
  const file = pathOf(name);
  if (nextCode === undefined) {
    const write = async () => {
      await writeMigration(folder, name, { ...next, hash });
      await removeUnfinished(folder);
    };
    return { ok: true, file, workedOut: [], write };
  }
  const given = { file: nextCodePath, text: codeFor(name, nextCode) };
  const code = await codeOf(describe, given, { migration: next, name }, last, { confirm });
  if (!code.ok) {
    return code;
  }
  const write = async () => {
    // This file first: a run that stops here finds the code under its old name, and goes on.
    await writeMigration(folder, name, { ...next, hash, code: code.code });
    await renameCode(folder, name, nextCode);
    await removeUnfinished(folder);
  };
  return { ok: true, file, workedOut: code.workedOut, write };
}

/** It stopped the last time after it had written the finished file. */
async function endAsBefore(
  folder: string,
  last: FinishedMigration,
  before: FinishedMigration | undefined,
  nextCode: string | undefined,
  describe: DescribeCode,
): Promise<Outcome<ReadyToWrite>> {
  const { name, migration } = last;
  const file = pathOf(name);
  if (nextCode === undefined || migration.code === undefined || !isHalfFinished(last, nextCode)) {
    return { ok: true, file, workedOut: [], write: () => removeUnfinished(folder) };
  }
  // Nobody has heard yet what it works out.
  const given = { file: nextCodePath, text: codeFor(name, nextCode) };
  const code = await codeOf(describe, given, last, before, { known: migration.code });
  if (!code.ok) {
    return code;
  }
  const write = async () => {
    await renameCode(folder, name, nextCode);
    await removeUnfinished(folder);
  };
  return { ok: true, file, workedOut: code.workedOut, write };
}

function wrongStart(last: FinishedMigration | undefined): MigrationProblem {
  const message =
    last === undefined
      ? "The migration that this plan follows is not there."
      : `The migration ${last.name} was finished after this plan was made.`;
  const where = [{ file: nextPath }, ...(last === undefined ? [] : [{ file: pathOf(last.name) }])];
  return { code: "migration.wrong_start", message, where, fix: "Plan again." };
}

const cannotLoad: DescribeCode = () => {
  throw new TypeError("A migration of this app has code, and nobody said how it is loaded.");
};

async function codeOf(
  describe: DescribeCode,
  given: { readonly file: string; readonly text: string },
  { migration }: FinishedMigration,
  before: FinishedMigration | undefined,
  answers: CodeAnswers,
): Promise<Outcome<CodeRecorded>> {
  const described = await describe(given);
  return described.ok
    ? recordCode(migration, before?.migration, { ...given, changes: described.changes }, answers)
    : described;
}

/** What the files have to say of code that was changed since. It writes nothing. */
async function correctionsOf(
  finished: History["finished"],
  confirm: readonly ChangeRef[],
  describe: DescribeCode,
): Promise<Outcome<{ readonly corrected: readonly FinishedMigration[]; readonly workedOut: readonly WorkedOutBy[] }>> {
  const corrected: FinishedMigration[] = [];
  const workedOut: WorkedOutBy[] = [];
  for (const [at, one] of finished.entries()) {
    const { name, migration, code: text } = one;
    const { code: known } = migration;
    if (known === undefined || text === undefined || hashOfCode(text) === known.hash) {
      continue;
    }
    const given = { file: `migrations/${name}.ts`, text };
    const code = await codeOf(describe, given, one, finished[at - 1], { confirm, known });
    if (!code.ok) {
      return code;
    }
    corrected.push({ name, migration: { ...migration, code: code.code } });
    workedOut.push(...code.workedOut);
  }
  return { ok: true, corrected, workedOut };
}

const failed = (...problems: MigrationProblem[]) => ({ ok: false, problems }) as const;

/** Writing over a finished migration would lose it. So a second one within the same second is one second later. */
function freeName(slug: string, taken: ReadonlySet<string>): string {
  for (let time = Date.now(); ; time += 1000) {
    const name = `${new Date(time).toISOString().replace(/\D/g, "").slice(0, 14)}-${slug}`;
    if (!taken.has(name)) {
      return name;
    }
  }
}

/** Rule 27. Nothing is found if the last finished migration leads to this model. */
export async function checkHistory(
  folder: string,
  model: Model,
  packages: Readonly<Record<string, string>>,
): Promise<readonly MigrationProblem[]> {
  const read = await readHistory(folder);
  if (!read.ok) {
    return read.problems;
  }
  const { finished, next, nextCode } = read.history;
  if (next !== undefined) {
    const fix = "Finish it, or remove it if nothing changed.";
    const message = "The migration next.json is not finished.";
    return [{ code: "migration.unfinished", message, where: [{ file: nextPath }], fix }];
  }
  if (nextCode !== undefined) {
    const fix = "Plan its migration and finish it, or remove the code.";
    const message = "The code in next.ts belongs to no finished migration, so it never ran.";
    return [{ code: "migration.unfinished", message, where: [{ file: nextCodePath }], fix }];
  }
  const difference = differenceSince(finished.at(-1)?.migration, model, packages);
  if (difference.ok && difference.changes.length === 0 && difference.adopted.length === 0) {
    return [];
  }
  const message = "The schema of the app differs from its last finished migration.";
  const fix = "Plan a migration and finish it.";
  return [{ code: "migration.missing", message, where: [{ file: "migrations" }], fix }];
}
