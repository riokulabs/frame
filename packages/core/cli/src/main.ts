#!/usr/bin/env node
// The program: it reads what was typed, runs the command and writes the answer (RFC 26).
import type { Json } from "@unpublished/contracts";
import { asJson, asText, type CliAnswer, exitCodeOf, failed } from "./answer.ts";
import { commands } from "./commands/commands.ts";
import { helpLines } from "./help.ts";
import { readCall, wantsJson } from "./options.ts";

async function answerTo(args: readonly string[]): Promise<{ answer: CliAnswer; lines: readonly string[] }> {
  const read = readCall(args, commands);
  if (!read.ok) {
    return { answer: failed([read.problem]), lines: [] };
  }
  const { command, options } = read;
  if (command === undefined || options.help === true) {
    const lines = helpLines(command, commands);
    return { answer: { ok: true, result: { help: lines.join("\n") }, problems: [] }, lines };
  }
  const answer = await command.run({ folder: process.cwd(), options });
  const { result }: { result: Json } = answer;
  return { answer, lines: result === null ? [] : command.inWords(result) };
}

/** Gives the exit code. */
export async function main(args: readonly string[]): Promise<number> {
  const { answer, lines } = await answerTo(args);
  process.stdout.write(wantsJson(args) ? asJson(answer) : asText(answer, lines));
  return exitCodeOf(answer);
}

if (import.meta.main) {
  // Not process.exit: it could cut off an answer that goes into a pipe.
  process.exitCode = await main(process.argv.slice(2));
}
