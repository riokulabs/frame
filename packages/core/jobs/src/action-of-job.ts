// A job with `writes` is an action that only the job runs. So rights, hooks and the history know it like any other.
import type { ActionDefinition, JobDefinition } from "@unpublished/contracts";

/** `definition` is one that `makeJobs` has checked. Nothing for a job that only reads. */
export function actionOfJob({
  name,
  input = {},
  writes,
  ...more
}: Omit<JobDefinition, "run">): ActionDefinition | undefined {
  if (writes === undefined) {
    return undefined;
  }
  const { runsAs, calls, emits, rounds } = more;
  return {
    kind: "action",
    name,
    summary: `The job ${name}`,
    input,
    output: {},
    risk: "risky",
    writes,
    ...(runsAs !== undefined && { runsAs }),
    ...(calls !== undefined && { calls }),
    ...(emits !== undefined && { emits }),
    ...(rounds !== undefined && { rounds }),
    run() {
      throw new TypeError("This action runs only as its job.");
    },
  };
}
