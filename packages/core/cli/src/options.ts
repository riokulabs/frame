// Reads what was typed: which command, and its options (RFC 26 rules 2, 4 and 5).
import { parseArgs } from "node:util";
import { closestName, type Json } from "@unpublished/contracts";
import { quoted } from "@unpublished/kernel";
import type { CliAnswer, CliCode, CliProblem } from "./answer.ts";
import { program } from "./program.ts";

export type Options = Readonly<Record<string, { readonly type: "string" | "boolean"; readonly help: string }>>;
type Values = Readonly<Record<string, string | boolean | undefined>>;

export interface CommandCall {
  /** Where the search for the app begins. */
  readonly folder: string;
  readonly options: Values;
}

export interface Command<Result extends Json = Json> {
  /** One word or two, such as "migrate plan". */
  readonly name: string;
  /** For `--help`: what it does, and whether it is safe for the app of a stranger (RFC 26 rule 49). */
  readonly about: readonly string[];
  readonly options: Options;
  run(call: CommandCall): Promise<CliAnswer<Result>>;
  /** The same as `result`, in lines for a person. */
  inWords(result: Result): readonly string[];
}

/** What every command takes. */
export const common = {
  help: { type: "boolean", help: "Show this text" },
  json: { type: "boolean", help: "Give the answer as one JSON object" },
} as const satisfies Options;

export type Read =
  | { readonly ok: true; readonly command: Command | undefined; readonly options: Values }
  | { readonly ok: false; readonly problem: CliProblem };

const tokensOf = (args: readonly string[], options: Options) =>
  parseArgs({ args: [...args], options, strict: false, allowPositionals: true, tokens: true }).tokens;
type Token = ReturnType<typeof tokensOf>[number];

const wrong = (code: CliCode, message: string, fix: string): { ok: false; problem: CliProblem } => ({
  ok: false,
  problem: { code, where: ["command line"], message, fix },
});

/** Whether the answer has to be JSON. It is asked first, so that a wrong option is answered in the right form too. */
export const wantsJson = (args: readonly string[]): boolean =>
  tokensOf(args, common).some((token) => token.kind === "option" && token.name === "json");

/** The first thing that is wrong with the options. No answer shows a value or a word too many: it can be a password. */
function wrongOption(tokens: readonly Token[], options: Options, help: string) {
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== "option") {
      continue;
    }
    const { name, value } = token;
    const shown = quoted(token.rawName);
    if (!Object.hasOwn(options, name)) {
      const nearest = closestName(name, Object.keys(options));
      const fix = nearest === undefined ? help : `write "--${nearest}".`;
      return wrong("cli.unknown_option", `There is no option ${shown} here.`, fix);
    }
    if (seen.has(name)) {
      return wrong("cli.invalid_value", `The option ${shown} is given twice.`, "give it once.");
    }
    seen.add(name);
    const takesValue = options[name]?.type === "string";
    if (!takesValue && value !== undefined) {
      return wrong("cli.invalid_value", `The option ${shown} takes no value.`, `write "--${name}" alone.`);
    }
    // An empty one is most likely a variable of the shell that is not set.
    if (takesValue && (!value || (!token.inlineValue && value.length > 1 && value.startsWith("-")))) {
      return wrong("cli.invalid_value", `The option ${shown} has no value.`, `write "--${name}=" and the value.`);
    }
  }
  return undefined;
}

function unknownCommand(first: string | undefined, both: string, names: readonly string[]) {
  const all = `"${program} --help" names all commands.`;
  if (first === undefined) {
    return wrong("cli.unknown_command", "No command is given.", all);
  }
  const shown = names.some((name) => name.startsWith(`${first} `)) ? both : first;
  const nearest = closestName(both, names) ?? closestName(first, names);
  const fix = nearest === undefined ? all : `write "${program} ${nearest}".`;
  return wrong("cli.unknown_command", `There is no command ${quoted(shown)}.`, fix);
}

/** Without a command, only `--help` is right. */
export function readCall(args: readonly string[], commands: readonly Command[]): Read {
  const typed = tokensOf(args, common);
  const start = typed.findIndex(({ kind }) => kind === "positional");
  const [one, two] = start === -1 ? [] : typed.slice(start);
  const before = start === -1 ? typed : typed.slice(0, start);
  const early = wrongOption(before, common, `write the command first. "${program} --help" names all.`);
  if (early !== undefined) {
    return early;
  }
  if (one?.kind !== "positional") {
    const asksHelp = before.some((token) => token.kind === "option" && token.name === "help");
    const names = commands.map(({ name }) => name);
    return asksHelp ? { ok: true, command: undefined, options: { help: true } } : unknownCommand(undefined, "", names);
  }
  const both = two?.kind === "positional" ? `${one.value} ${two.value}` : one.value;
  const command = commands.find(({ name }) => name === both) ?? commands.find(({ name }) => name === one.value);
  if (command === undefined) {
    return unknownCommand(
      one.value,
      both,
      commands.map(({ name }) => name),
    );
  }
  const rest = args.toSpliced(one.index, command.name.split(" ").length);
  const options = { ...common, ...command.options };
  const help = `"${program} ${command.name} --help" names all options.`;
  const tokens = tokensOf(rest, options);
  const mistake = wrongOption(tokens, options, help);
  if (mistake !== undefined) {
    return mistake;
  }
  if (tokens.some(({ kind }) => kind === "positional")) {
    return wrong("cli.invalid_value", `There is a word too many after "${command.name}".`, help);
  }
  return { ok: true, command, options: parseArgs({ args: rest, options, strict: true }).values };
}
