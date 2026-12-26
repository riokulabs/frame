// What the start says of a job that the definition alone cannot show: whether its role exists. And where a job stands.
import { type LoadedApp, safeText, safeValue } from "@unpublished/contracts";
import type { JobProblem, KnownJob } from "@unpublished/jobs";
import type { OwnCode } from "./own-code.ts";

type Loaded = Pick<LoadedApp, "plugins" | "holdsSecret">;

/** The name of a job for a message, and the place of one of its entries. */
export function shownJob({ owner, name }: KnownJob, own: OwnCode, { plugins, holdsSecret }: Loaded) {
  const shown = holdsSecret(name) ? "whose name contains a secret" : safeText(name);
  const file = own.entries.find((entry) => entry.kind === "job" && entry.name === name)?.file;
  const from = plugins.find(({ key }) => key === owner)?.name;
  const whose = owner === "app" ? safeText(file ?? owner) : `${safeText(owner)} (${safeText(from ?? owner)})`;
  return { shown, at: (entry: string) => `${whose}: ${shown}: ${entry}` };
}

/** No code runs as an owner. With another wrong name, each run would fail, and nobody would see it at the start. */
export function unknownJobRoles(
  jobs: ReadonlyMap<string, KnownJob>,
  own: OwnCode,
  loaded: Loaded,
): readonly JobProblem[] {
  const roles = new Set(own.entries.filter(({ kind }) => kind === "role").map(({ name }) => name));
  return [...jobs.values()].flatMap((job) => {
    const { owner, runsAs } = job;
    const isOfApp = owner === "app";
    const isKnown = isOfApp ? runsAs !== "owner" && roles.has(String(runsAs)) : runsAs === `${owner}.system`;
    if (runsAs === undefined || isKnown) {
      return [];
    }
    const { shown, at } = shownJob(job, own, loaded);
    const role = loaded.holdsSecret(runsAs) ? "with a secret in its name" : safeValue(runsAs);
    return [
      {
        code: "job.invalid_definition",
        message: `The job ${shown} runs as ${role}, and that is no role ${isOfApp ? "of the app that code may have" : "that this plugin may have"}.`,
        where: [at("runsAs")],
        fix: isOfApp
          ? "write the name of a role in access/."
          : "take it out: a job of a plugin has the role of the plugin.",
      },
    ];
  });
}
