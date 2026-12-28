// The program: it reads what was typed, runs the command and writes the answer (RFC 26).
import { resolve } from "node:path";
import type { Json } from "@unpublished/contracts";
import { warningInWords } from "@unpublished/kernel";
import { asJson, asText, type CliAnswer, type CliProblem, exitCodeOf, failed } from "./answer.ts";
import { commands } from "./commands/commands.ts";
import { helpLines } from "./help.ts";
import { internalError } from "./internal-error.ts";
import { nearestApp } from "./nearest.ts";
import { type Command, type Read, readCall, wantsJson } from "./options.ts";
import { agrees, askFor, isThere, typed } from "./person.ts";
import { program } from "./program.ts";
import { runCommand } from "./traced.ts";

type Answered = Promise<{ answer: CliAnswer; lines: readonly string[]; note?: string | undefined }>;

/** The app that the command is about, or the folder of the new one. */
async function folderFor(command: Command, read: Read & { ok: true }, json: boolean): ReturnType<typeof nearestApp> {
  const here = process.cwd();
  const { makesApp, name } = command;
  if (makesApp !== undefined) {
    const how = { written: "<folder>", fix: `write "${program} ${name} <folder>", with the name of a new one.` };
    const typed =
      read.folder === undefined
        ? await askFor("folder", makesApp, json, how)
        : { ok: true as const, value: read.folder };
    return typed.ok ? { ok: true, folder: resolve(here, typed.value) } : typed;
  }
  // Whoever names a folder has looked whose it is.
  const { app } = read.options;
  return typeof app === "string" ? { ok: true, folder: resolve(here, app) } : nearestApp(here);
}

const refused = async (problem: CliProblem): Answered => ({ answer: failed([problem]), lines: [] });

/** Everything that is wrong with the call comes before a missing value (rule 7), and both before the app is read. */
async function answerTo(args: readonly string[], known: readonly Command[]): Answered {
  const read = readCall(args, known);
  if (!read.ok) {
    return refused(read.problem);
  }
  const { command, options } = read;
  if (command === undefined || options.help === true) {
    const lines = helpLines(command, known);
    return { answer: { ok: true, result: { help: lines.join("\n") }, problems: [] }, lines };
  }
  const app = await folderFor(command, read, wantsJson(args, known));
  if (!app.ok) {
    return refused(app.problem);
  }
  const given = { ...options };
  for (const [name, { needed, help }] of Object.entries(command.options)) {
    if (needed && given[name] === undefined) {
      const asked = await askFor(name, help, wantsJson(args, known));
      if (!asked.ok) {
        return refused(asked.problem);
      }
      given[name] = asked.value;
    }
  }
  const answer = await runCommand(command, {
    folder: app.folder,
    options: given,
    ...(read.word !== undefined && { word: read.word }),
    isPersonThere: isThere(wantsJson(args, known)),
    agrees: (question) => agrees(question, wantsJson(args, known)),
    typed: (question) => typed(question, wantsJson(args, known)),
    warn: (problem) => {
      if (!wantsJson(args, known)) {
        process.stderr.write(warningInWords(problem));
      }
    },
  });
  const { result }: { result: Json } = answer;
  return result === null
    ? { answer, lines: [] }
    : { answer, lines: command.inWords(result, answer.ok), note: command.note?.(result) };
}

/** Gives the exit code. Only tests know other commands. */
export async function main(args: readonly string[], known: readonly Command[] = commands): Promise<number> {
  // Node.js would print the whole error, and it could hold a password.
  const { answer, lines, note } = await answerTo(args, known).catch((error: unknown) => refused(internalError(error)));
  process.stdout.write(wantsJson(args, known) ? asJson(answer) : asText(answer, lines));
  if (note !== undefined && !wantsJson(args, known)) {
    process.stderr.write(`${note}\n`);
  }
  return exitCodeOf(answer);
}
