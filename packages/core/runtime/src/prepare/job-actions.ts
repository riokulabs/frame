// The actions of the jobs with `writes`, for the catalog of the app.
import type { Author } from "@unpublished/actions";
import type { ActionProblem, JobDefinition } from "@unpublished/contracts";
import { actionOfJob, type JobProblem, makeJobs } from "@unpublished/jobs";

/** `checked` is empty after a mistake in one: the catalog would name the same mistake a second time. */
export function readJobs(
  model: Parameters<typeof makeJobs>[0],
  authors: readonly Author[],
  holdsSecret: (text: string) => boolean,
) {
  const jobs = makeJobs(model, authors, holdsSecret);
  return { jobs, checked: jobs.ok ? authors : [] };
}

/** With the actions of their jobs, which have to be checked already. Both lists have the same owners in the same order. */
export function withJobs(authors: readonly Author[], jobs: readonly Author[]) {
  const byJob = new Set<string>();
  const all = authors.map((author, index): Author => {
    const { definitions = [], places = [], exports = [] } = jobs[index] ?? {};
    const found = definitions.flatMap((one, at) => {
      const action = actionOfJob(one as JobDefinition);
      return action === undefined ? [] : [{ action, place: places[at] ?? "", exported: exports[at] ?? "" }];
    });
    for (const { action } of found) {
      byJob.add(action.name);
    }
    return {
      ...author,
      definitions: [...author.definitions, ...found.map(({ action }) => action)],
      // Each action has the place of its job. A plugin has none.
      ...(author.places && { places: [...author.places, ...found.map(({ place }) => place)] }),
      ...(author.exports && { exports: [...author.exports, ...found.map(({ exported }) => exported)] }),
    };
  });
  return { authors: all, byJob };
}

/** Whoever wrote the job knows of no action that could have the same name twice. */
export function ofJob(problem: ActionProblem, jobs: ReadonlySet<string>): ActionProblem | JobProblem {
  // The catalog has left out what contains a secret, so its text is kept and not written anew.
  return problem.code === "action.duplicate_name" && problem.actions.some((one) => jobs.has(one))
    ? {
        code: "job.duplicate_name",
        message: problem.message.replace("this action", "this action, which a job with writes is too,"),
        where: problem.where,
        fix: "give the job another verb.",
      }
    : problem;
}
