// The inputs that an author gives for the actions of an app (RFC 33 rules 21 and 23).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { type CatalogAction, closestName, safeValue } from "@unpublished/contracts";
import { loadFiles } from "@unpublished/kernel";
import type { TestClient, TestWorkspace } from "../app/app.ts";
import { isObject } from "../promises/promises.ts";
import type { Difference } from "../run-report/run-report.ts";

/** Makes in this new workspace what the action needs, and gives its input. Without `as`, `system` asks. */
export type Sample = (workspace: TestWorkspace) => Promise<{ readonly input: unknown; readonly as?: TestClient }>;

/** For `export default` in `samples.ts`. Each sample stands under the name of its action. */
export function defineSamples(samples: Readonly<Record<string, Sample>>): Readonly<Record<string, Sample>> {
  return samples;
}

export interface SamplesRead {
  /** By the name of the action. Those without a mistake. */
  readonly samples: ReadonlyMap<string, Sample>;
  readonly problems: readonly Difference[];
}

const files = ["samples.ts", "samples.js"];

/** Runs the file with the samples in this folder, if there is one. */
export async function readSamples(folder: string, catalog: readonly CatalogAction[]): Promise<SamplesRead> {
  const samples = new Map<string, Sample>();
  const problems: Difference[] = [];
  const file = files.find((name) => existsSync(join(folder, name)));
  if (file === undefined) {
    return { samples, problems };
  }
  const refuse = (says: string, fix: string, name?: string) => {
    problems.push({
      code: "test.invalid_samples",
      file,
      ...(name !== undefined && { name }),
      says,
      where: [file],
      fix,
    });
  };
  const loaded = await loadFiles(folder, [file]);
  if (!loaded.ok) {
    for (const { message, fix } of loaded.problems) {
      refuse(message, fix);
    }
    return { samples, problems };
  }
  const given = loaded.exports.find(({ name }) => name === "default")?.value;
  if (!isObject(given)) {
    refuse("The file has no samples as its default export.", "write export default defineSamples({ ... }).");
    return { samples, problems };
  }
  const known = catalog.map(({ name }) => name);
  for (const [name, sample] of Object.entries(given)) {
    if (!known.includes(name)) {
      const meant = closestName(name, known);
      const instead = meant === undefined ? "the name of an action of this app" : safeValue(meant);
      refuse(`No action has the name ${safeValue(name)}.`, `write ${instead}, or take it out.`, name);
    } else if (typeof sample !== "function") {
      const example = "async (workspace) => ({ input: {} })";
      refuse(
        `The sample for ${safeValue(name)} is no function.`,
        `write a function that gives the input, such as ${example}.`,
        name,
      );
    } else {
      samples.set(name, sample as Sample);
    }
  }
  return { samples, problems };
}
