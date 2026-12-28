// The app of a trial: a copy of the example "invoicing" with what the trial needs to see its jobs.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { TrialContainers } from "./containers.ts";

export const repository = join(import.meta.dirname, "../../..");
/** Node.js in the version of .node-version. */
export const nodeImage =
  "docker.io/library/node@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214";
export const commandIn = (root: string) => join(root, "packages/core/cli/dist/command.js");
export const command = commandIn(repository);

export interface Change {
  readonly file: string;
  readonly from: string;
  readonly to: string;
}

/** How long a bill takes. In the example it is written in a moment, and hardly any kill would meet that. */
const billTakesMs = 1000;
/**
 * What an app does once a change is saved, before it answers, such as telling another service. A server that dies in this moment has saved a
 * change of which nobody hears. Without it, that moment is about a millisecond long, and hardly any kill would meet it.
 */
const afterSaving = `import { around } from "@unpublished/sdk";

export const afterSaving = around("/invoices/*", async (_, next) => {
  await next();
  await new Promise((resolve) => setTimeout(resolve, 150));
});
`;

/**
 * An invoice can be sent only once, whatever happens. One that is written twice is there twice, so a repeat key that was lost in
 * that moment would show here.
 */
const draft = `import { date, id, reply, route } from "@unpublished/sdk";

export const draft = route("POST /invoices/drafts", {
  body: { project: id("project", { required: true }), due: date({ required: true }) },
  action: "invoice.draft",
  writes: ["invoice"],
  async handle({ body: { project, due }, data }) {
    const { id, version } = await data.invoice.create({ project, total: { amount: "120.00", currency: "EUR" }, due });
    return reply({ id, version }, { status: 201 });
  },
});
`;

export const changesFor = (receiver: string): readonly Change[] => [
  { file: "services/mailing.ts", from: "https://mail.example.com/letters", to: `http://${receiver}/letters` },
  { file: "routes/invoices.ts", from: '{ after: "7 days" }', to: '{ after: "5 seconds" }' },
  {
    file: "jobs/bill-later.ts",
    from: "async run({ input: { project, due }, data, use }) {",
    to: `async run({ input: { project, due }, data, use, job }) {
    console.log(JSON.stringify({ trial: "job started", at: Date.now(), job: job.id, project }));
    await new Promise((resolve) => setTimeout(resolve, ${billTakesMs}));`,
  },
  // Ana makes the token with which the sender asks.
  {
    file: "access/roles.ts",
    from: 'allow("customer.read"),',
    to: 'allow("core.token.create"),\n    allow("invoice.draft"),\n    allow("customer.read"),',
  },
];

const git = (root: string, ...args: readonly string[]) =>
  execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });

/**
 * Only what Git knows. Beside it can stand what somebody needs for their own computer, such as the password of a database or a session,
 * and a kept database with its app goes into the public repository.
 */
export const filesOfExample = (root: string, example: string): readonly string[] =>
  git(root, "ls-files", "-z", "--", `${example}/`)
    .split("\0")
    .filter((file) => file !== "")
    .map((file) => file.slice(example.length + 1));
/** Files of the examples that say something else than in the last commit. */
export const changedExamples = (root: string): string => git(root, "status", "--porcelain", "--", "examples/").trim();

/** `folder` has to stand in the repository, or Node.js does not find the packages. */
export function copyExample(name: string, folder: string, changes: readonly Change[]): void {
  const example = `examples/${name}`;
  for (const file of filesOfExample(repository, example).filter((one) => !one.startsWith("tests/"))) {
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    copyFileSync(join(repository, example, file), join(folder, file));
  }
  for (const { file, from, to } of changes) {
    changeFile(join(folder, file), from, to);
  }
}

export function copyApp(folder: string, changes: readonly Change[]): void {
  copyExample("invoicing", folder, changes);
  writeFileSync(join(folder, "routes/after-saving.ts"), afterSaving);
  writeFileSync(join(folder, "routes/draft.ts"), draft);
}

export function changeFile(path: string, from: string, to: string): void {
  const text = readFileSync(path, "utf8");
  if (!text.includes(from)) {
    throw new Error(`${path} has no "${from}" any more. Change what the trial looks for there.`);
  }
  writeFileSync(path, text.replace(from, to));
}

export const removeApp = (folder: string) => rmSync(folder, { recursive: true, force: true });

/** Makes the tables, signs somebody up with this role, and gives a token for the sender. */
export async function prepareApp(
  containers: TrialContainers,
  folder: string,
  environment: Readonly<Record<string, string>>,
  role = "accountant",
): Promise<string> {
  const { ended } = containers.start({
    ...{ name: "prepare", image: nodeImage, processors: 2, memory: "1g", folder, environment },
    command: ["node", join(import.meta.dirname, "sign-up.ts"), command, role],
    volumes: [`${repository}:${repository}:ro`, `${folder}:${folder}`],
  });
  const { code, output, errors } = await ended;
  const token = /^token (\S+)$/mu.exec(output)?.[1];
  if (code !== 0 || token === undefined) {
    throw new Error(`The app could not be prepared:\n${output}\n${errors}`);
  }
  return token;
}
