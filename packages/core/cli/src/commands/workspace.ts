// `workspace create`: a new company in an app that serves many (RFC 35).
import { ownerRole } from "@unpublished/contracts";
import { createWorkspace } from "@unpublished/control-plane";
import { fitsWhole, listFits, openDatabase, openDirectory, readHistory, whileCommandRuns } from "@unpublished/database";
import { addressOf, scheduleTimes } from "@unpublished/runtime";
import { type CliAnswer, type CliProblem, failed } from "../answer.ts";
import { appProblem } from "../database-problem.ts";
import type { Command } from "../options.ts";
import { program } from "../program.ts";
import { type Target, targetOfApp } from "../target.ts";

type Created = { id: string; name: string };

const noName: CliProblem = {
  ...{ code: "cli.missing_value", where: ["command line"] },
  message: "This command has to know how the new workspace is called.",
  fix: `write "${program} workspace create" and the name, such as "acme".`,
};
const onlyOne: CliProblem = {
  ...{ code: "workspace.only_one", where: ['settings["core"]["workspaces"]'] },
  message: "This app has one workspace, and there cannot be another one.",
  fix: 'write "many" there, and the name of another empty database as "controlDatabaseName". Then expand the database.',
};
const fixes = {
  "workspace.invalid_name": 'write another name, such as "acme".',
  "workspace.exists": "write another name.",
  "workspace.unavailable": "run this with a newer release of the app.",
};

async function createAt(target: Target, folder: string, name: string): Promise<CliAnswer<Created>> {
  const past = await readHistory(folder);
  if (!past.ok) {
    return failed(past.problems);
  }
  const connection = await target.connect();
  if (!connection.ok) {
    return failed(connection.problems);
  }
  const address = addressOf(connection.core, false);
  if (address === undefined) {
    throw new TypeError("A setting of the database is missing, and nobody said so.");
  }
  const { controlName, ...records } = address;
  const database = await openDatabase({ ...records, max: 1 });
  try {
    const list = controlName === undefined ? undefined : { ...records, name: controlName, max: 1 };
    const elsewhere = await listFits(database, list);
    if (elsewhere !== undefined) {
      return failed([elsewhere]);
    }
    if (list === undefined) {
      return failed([onlyOne]);
    }
    const unfit = await fitsWhole(database, past.history);
    if (unfit !== undefined) {
      return failed([unfit]);
    }
    const ended = await whileCommandRuns(database, { command: "workspace create", history: past.history }, async () => {
      const directory = await openDirectory(list);
      return createWorkspace(directory, database, name, scheduleTimes).finally(directory.close);
    });
    if ("problem" in ended) {
      return failed([ended.problem]);
    }
    const outcome = ended.value;
    if (!outcome.ok) {
      const { code, message } = outcome;
      return failed([{ code, where: ["command line"], message, fix: fixes[code] }]);
    }
    return { ok: true, result: { id: outcome.workspace.id, name }, problems: [] };
  } finally {
    await database.close();
  }
}

export const workspaceCreate: Command<Created> = {
  name: "workspace create",
  usesDatabase: true,
  word: "name",
  about: [
    "Make a workspace, in an app that serves many",
    "After a stop, the same command goes on where it was. Nobody is a member of a new workspace: member add makes the",
    "first one. It runs no code of the app or a plugin, but it sends the password of the database to the host that the",
    "app names.",
  ],
  options: {},
  async run({ folder, word }) {
    if (word === undefined) {
      return failed([noName]);
    }
    const read = await targetOfApp(folder);
    if (!read.ok) {
      return failed(read.problems);
    }
    try {
      return await createAt(read.target, folder, word);
    } catch (error) {
      return failed([appProblem(error, "Then run this again: it goes on where it stopped.")]);
    }
  },
  inWords: ({ id, name }) => [
    `Made the workspace ${name}. Its ID is ${id}.`,
    `Nobody is in it yet. For the first member: "${program} member add --workspace=${name} --address=you@example.com --roles=${ownerRole}".`,
  ],
};
