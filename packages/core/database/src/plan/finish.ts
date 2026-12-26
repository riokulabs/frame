// Finishes the plan of an app, and finds an app without a finished migration (RFC 18 rules 1, 23 to 27 and 30).

import { safeValue } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import { differenceSince } from "./difference.ts";
import { readHistory } from "./history.ts";
import { lateUniqueIn } from "./late-unique.ts";
import { findOpen } from "./losses.ts";
import { hashOfMigration, type MigrationProblem, type Outcome } from "./migration.ts";
import { removeUnfinished, unfinishedName, writeMigration } from "./write.ts";

const slugForm = /^[a-z0-9-]{1,40}$/;
const pathOf = (name: string) => `migrations/${name}.json`;
const nextPath = pathOf(unfinishedName);

/** Gives the path of the finished file, from the folder of the app. Throws for a wrong slug, or if it cannot write. */
export async function finishMigration(
  folder: string,
  { slug }: { readonly slug: string },
): Promise<Outcome<{ readonly file: string }>> {
  if (!slugForm.test(slug)) {
    throw new RangeError(
      `A slug has 1 to 40 small letters, digits and hyphens. This one does not: ${safeValue(slug)}.`,
    );
  }
  const read = await readHistory(folder);
  if (!read.ok) {
    return read;
  }
  const { finished, next } = read.history;
  if (next === undefined) {
    const message = "There is no unfinished migration.";
    return failed({ code: "migration.missing", message, where: [{ file: nextPath }], fix: "Plan one first." });
  }
  const last = finished.at(-1);
  const hash = hashOfMigration(next);
  if (last !== undefined && last.migration.hash === hash) {
    await removeUnfinished(folder); // It ended here the last time.
    return { ok: true, file: pathOf(last.name) };
  }
  if (next.after !== (last?.migration.hash ?? null)) {
    const message =
      last === undefined
        ? "The migration that this plan follows is not there."
        : `The migration ${last.name} was finished after this plan was made.`;
    const where = [{ file: nextPath }, ...(last === undefined ? [] : [{ file: pathOf(last.name) }])];
    return failed({ code: "migration.wrong_start", message, where, fix: "Plan again." });
  }
  const open = findOpen(next);
  if (open.length > 0) {
    return failed(...open);
  }
  const name = freeName(slug, new Set(finished.map((one) => one.name)));
  await writeMigration(folder, name, { ...next, hash });
  await removeUnfinished(folder);
  return { ok: true, file: pathOf(name) };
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
  const { finished, next } = read.history;
  if (next !== undefined) {
    const fix = "Finish it, or remove it if nothing changed.";
    const message = "The migration next.json is not finished.";
    return [{ code: "migration.unfinished", message, where: [{ file: nextPath }], fix }];
  }
  const difference = differenceSince(finished.at(-1)?.migration, model, packages);
  if (difference.ok && difference.changes.length === 0 && difference.adopted.length === 0) {
    return lateUniqueIn(read.history, model);
  }
  const message = "The schema of the app differs from its last finished migration.";
  const fix = "Plan a migration and finish it.";
  return [{ code: "migration.missing", message, where: [{ file: "migrations" }], fix }];
}
