// An app whose tickets have fields of the plugins csat and nps, and its migrations.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { Collection, Field, HiddenField, IndexPart } from "@unpublished/schema";
import { type Answers, finishMigration, type Migration, planMigration, readHistory } from "../../src/plan/plan.ts";
import { app, csat } from "../fixtures/helpdesk-model.ts";
import { realCollection, realModel } from "../fixtures/real-model.ts";

export const nps = (id: string) => ({ owner: "nps", id });
export const colTicket = app("col_ticket");

export const subject: Field = { ...app("fld_subject"), name: "subject", type: "text", required: false };
export const skip: Field = {
  ...{ ...csat("fld_cs_skp"), name: "csat_skip", type: "boolean", required: false },
  ...{ default: false, personal: false },
};
export const agent: Field = {
  ...{ ...csat("fld_cs_agt"), name: "csat_agent", type: "relation", target: { owner: "core", id: "col_member" } },
  ...{ global: false, required: false, unique: false, onDelete: "unlink" },
};
export const rank: Field = {
  ...{ ...nps("fld_np_rnk"), name: "nps_rank", type: "integer", required: false, unique: false },
  ...{ min: 0, max: 10, personal: false },
};
export const ofCsat = [agent, skip];
export const bySkip: IndexPart[] = [{ field: csat("fld_cs_skp") }, { system: "createdAt" }];
export const byRank: IndexPart[] = [{ field: nps("fld_np_rnk") }];

/** A ticket of the app, with what plugins add in the order of a model. */
export const ticket = (added: Field[], indexes: IndexPart[][] = [], own: Field[] = [subject]) =>
  realCollection(colTicket, "ticket", [...own, ...added], { indexes });
export const hiddenIn = (collection: { owner: string; id: string }, ...fields: Field[]): HiddenField[] =>
  fields.map((field) => ({ collection, field }));
export const byExample = { csat: "@example/csat" };
export const byNps = { nps: "@example/nps" };

export type Step = [Collection[], Record<string, string>, Answers?];

export async function appWith(t: TestContext, ...steps: Step[]): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "hidden-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  for (const step of steps) {
    await finished(folder, ...step);
  }
  return folder;
}
export const plan = (folder: string, ...[collections, packages, answers]: Step) =>
  planMigration(folder, realModel(...collections), packages, answers);
/** Plans it and finishes it, and gives the file that this wrote. */
export async function finished(folder: string, ...step: Step): Promise<Migration> {
  const planned = await plan(folder, ...step);
  assert.ok(planned.ok, JSON.stringify(planned));
  const done = await finishMigration(folder, { slug: "step" });
  assert.ok(done.ok && done.file !== undefined, JSON.stringify(done));
  const read = await readHistory(folder);
  assert.ok(read.ok, JSON.stringify(read));
  return JSON.parse(await readFile(join(folder, done.file), "utf8"));
}
