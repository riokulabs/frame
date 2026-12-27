// What the start says of a job that the definition alone cannot show: whether its role exists, and whether
// anybody may do what it changes. And where a job stands.
import { type EntryProblem, fixForCodeAsOwner, type LoadedApp, safeText, safeValue } from "@unpublished/contracts";
import type { JobProblem, KnownJob } from "@unpublished/jobs";
import type { OwnCode } from "./own-code.ts";

type Loaded = Pick<LoadedApp, "plugins" | "holdsSecret">;

/** The name of a job for a message, and the place of one of its entries. */
function shownJob({ owner, name }: KnownJob, own: OwnCode, { plugins, holdsSecret }: Loaded) {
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
    const isKnown = isOfApp ? roles.has(String(runsAs)) : runsAs === `${owner}.system`;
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
          ? (fixForCodeAsOwner(runsAs) ?? "write the name of a role in access/.")
          : "take it out: a job of a plugin has the role of the plugin.",
      },
    ];
  });
}

/**
 * A job with `writes` needs a right with its name. A role of its own that has none is a mistake: no run could change anything.
 * Without a role, the person needs it. That nobody has it can be meant, such as in a new app, so it is a note.
 */
export function jobsWithoutRight(
  jobs: ReadonlyMap<string, KnownJob>,
  own: OwnCode,
  { loaded, isAllowed }: { readonly loaded: Loaded; readonly isAllowed: (action: string, role?: string) => boolean },
): { readonly problems: readonly EntryProblem[]; readonly notes: readonly EntryProblem[] } {
  const changing = [...jobs.values()].filter(({ writes }) => writes !== undefined);
  const roleOf = ({ owner, runsAs }: KnownJob) => (owner === "app" ? runsAs : `${owner}.system`);
  const named = (name: string) => (loaded.holdsSecret(name) ? "with a secret in its name" : safeValue(name));
  const without = changing.filter((job) => !isAllowed(job.name, roleOf(job)));
  const problems = without.flatMap((job): EntryProblem[] => {
    const role = roleOf(job);
    const { shown, at } = shownJob(job, own, loaded);
    return role === undefined
      ? []
      : [
          {
            code: "job.invalid_definition",
            message: `The role ${named(role)} may not do ${shown}, so this job could change nothing.`,
            where: [at("writes")],
            fix:
              job.owner === "app"
                ? `write allow(${named(job.name)}) in this role.`
                : `add ${named(job.name)} to the grants of "runsAs" in plugin.manifest.json.`,
          },
        ];
  });
  const forNobody = without.filter((job) => roleOf(job) === undefined).map((job) => shownJob(job, own, loaded));
  const [first] = forNobody;
  return {
    problems,
    notes:
      first === undefined
        ? []
        : [
            {
              code: "job.for_nobody",
              message: `These jobs can change nothing, because no role allows them: ${forNobody.map(({ shown }) => shown).join(", ")}.`,
              where: forNobody.map(({ at }) => at("writes")),
              fix: 'allow each in the roles of those who cause it, such as allow("invoice.remind"), or write runsAs.',
            },
          ],
  };
}
