// `key new tokens`: another key for the seals of tokens, so that nobody has to replace a token (RFC 63).
import {
  type DatabaseOptions,
  type EndOfOldKeys,
  listFits,
  mayNotWrite,
  openDatabase,
  openTokenKeys,
  readHistory,
  whileCommandRuns,
} from "@unpublished/database";
import { addressOf } from "@unpublished/runtime";
import { type CliAnswer, type CliProblem, failed } from "../answer.ts";
import { databaseProblem } from "../database-problem.ts";
import type { Command, CommandCall } from "../options.ts";
import { program } from "../program.ts";
import { type Target, targetOfApp } from "../target.ts";

type Made = {
  id: string;
  /** From then on, new tokens get it. */
  sealsAt: string;
  oldEndsAt: string;
  /** How many tokens counted right before the older keys ended. `null` if they go on. */
  stopped: number | null;
};

const wrong = (code: "cli.invalid_value" | "cli.missing_value", message: string, fix: string): CliProblem => ({
  ...{ code, where: ["command line"], message, fix },
});

/** What was typed, before the database is asked. */
function wantedIn({ word, options }: CommandCall): EndOfOldKeys | CliProblem {
  if (word !== "tokens") {
    const code = word === undefined ? "cli.missing_value" : "cli.invalid_value";
    return wrong(code, "This command has to know which key.", `write "${program} key new tokens".`);
  }
  const { "old-ends": end } = options;
  if (end !== undefined && end !== "now") {
    const fix = 'write "--old-ends=now", or leave it out: then the old key ends by itself once no token needs it.';
    return wrong("cli.invalid_value", '"--old-ends" can only be "now".', fix);
  }
  return end ?? "later";
}

const tokensIn = (count: number) => `${count} ${count === 1 ? "token" : "tokens"}`;

const noYes = wrong(
  "cli.missing_value",
  "Nobody said yes, so nothing was changed.",
  'run it in a terminal and agree, or write "--target=" and the name of the database, such as "desk@localhost:5432".',
);

/** Before the database is asked. A name that is given has to be right in any case, and a wrong one does not hear the right one. */
function refusalOf(
  { options, isPersonThere }: CommandCall,
  target: Target,
  oldEnds: EndOfOldKeys,
): CliProblem | undefined {
  const { target: given } = options;
  if (given !== undefined && given !== target.name) {
    return {
      ...{ code: "cli.wrong_target", where: ["command line: --target"] },
      message: '"--target" does not name the database of this app.',
      fix: "look which database the settings name. Nothing was changed.",
    };
  }
  return oldEnds === "now" && given === undefined && !isPersonThere ? noYes : undefined;
}

const isAgreed = async ({ options, agrees }: CommandCall, target: Target, count: number): Promise<boolean> =>
  options["target"] !== undefined ||
  agrees(
    `This ends every key for tokens in ${target.name} but the new one. ${tokensIn(count)} will stop, and for 60 seconds nobody can make a new one.`,
  );

async function makeAt(call: CommandCall, target: Target, oldEnds: EndOfOldKeys): Promise<CliAnswer<Made>> {
  const connection = await target.connect();
  if (!connection.ok) {
    return failed(connection.problems);
  }
  const address = addressOf(connection.core, true);
  if (address === undefined) {
    throw new TypeError("A setting of the database is missing, and nobody said so.");
  }
  const { controlName, ...records } = address;
  const list = controlName === undefined ? undefined : { ...records, name: controlName };
  const past = await readHistory(call.folder);
  if (!past.ok) {
    return failed(past.problems);
  }
  const database = await openDatabase({ ...records, max: 1 });
  try {
    // Before anything is written: a key beside the wrong list would count for nobody.
    const elsewhere = await listFits(database, list);
    if (elsewhere !== undefined) {
      return failed([elsewhere]);
    }
    const about = { command: "key new", history: past.history };
    const ended = await whileCommandRuns(database, about, () =>
      addKey(call, target, oldEnds, [list ?? records, records]),
    );
    return "problem" in ended ? failed([ended.problem]) : ended.value;
  } finally {
    await database.close();
  }
}

async function addKey(
  call: CommandCall,
  target: Target,
  oldEnds: EndOfOldKeys,
  [list, records]: readonly [DatabaseOptions, DatabaseOptions],
): Promise<CliAnswer<Made>> {
  const table = await openTokenKeys(list, records);
  try {
    const stopped = oldEnds === "now" ? await table.countTokens() : null;
    if (stopped !== null && !(await isAgreed(call, target, stopped))) {
      return failed([noYes]);
    }
    const made = await table.add(oldEnds);
    return made === undefined
      ? failed([
          {
            ...{ code: "migration.not_applied", where: [] },
            ...{
              message: "This database has no key for tokens yet.",
              fix: "Expand the database first: that makes one.",
            },
          },
        ])
      : { ok: true, result: { ...made, stopped }, problems: [] };
  } finally {
    await table.close();
  }
}

function problemOf(error: unknown): CliProblem {
  if (mayNotWrite(error)) {
    return {
      ...{ code: "database.failed", where: ['settings["core"]["databaseMigrationUser"]'] },
      message: "This account of the database may not write keys. That of the app never may.",
      fix: 'name the account for migrations in "databaseMigrationUser" and "databaseMigrationPassword".',
    };
  }
  return databaseProblem(error, "databaseMigration", "Then run this again.");
}

export const keyNew: Command<Made> = {
  name: "key new",
  usesDatabase: true,
  word: "tokens",
  about: [
    "Make a new key for the seals of tokens, while the app runs",
    "No token has to be replaced: the old key goes on for 373 days, until no token can need it. If a key has leaked,",
    "--old-ends=now ends all older ones at once. It runs no code of the app or a plugin, but it sends the password of the",
    "database to the host that the app names. It never shows a key.",
  ],
  options: {
    "old-ends": { type: "string", help: '"now" ends the older keys at once, and every token of the app with them' },
    target: {
      type: "string",
      help: "The name of the database, for --old-ends=now without a person, as desk@localhost:5432",
    },
  },
  async run(call) {
    const oldEnds = wantedIn(call);
    if (typeof oldEnds !== "string") {
      return failed([oldEnds]);
    }
    const read = await targetOfApp(call.folder, { forMigrations: true });
    if (!read.ok) {
      return failed(read.problems);
    }
    const refusal = refusalOf(call, read.target, oldEnds);
    if (refusal !== undefined) {
      return failed([refusal]);
    }
    try {
      return await makeAt(call, read.target, oldEnds);
    } catch (error) {
      return failed([problemOf(error)]);
    }
  },
  inWords: ({ id, sealsAt, oldEndsAt, stopped }) => [
    `Made the key ${id}.`,
    ...(stopped === null
      ? [
          `New tokens get it from ${sealsAt} on. The older keys go on until ${oldEndsAt}, so nobody has to replace a token.`,
        ]
      : [
          `The older keys have ended. ${tokensIn(stopped)} stopped: on every server within 15 seconds, and within 60 on one that cannot reach the database.`,
          `New tokens can be made from ${sealsAt} on.`,
        ]),
  ],
};
