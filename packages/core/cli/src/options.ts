// Reads what was typed: which command, and its options (RFC 26 rules 2, 4 and 5).
import { parseArgs } from "node:util";
import { closestName, type Json } from "@unpublished/contracts";
import { quoted, type warningInWords } from "@unpublished/kernel";
import type { CliAnswer, CliCode, CliProblem } from "./answer.ts";
import { program } from "./program.ts";

export interface Option {
  readonly type: "string" | "boolean";
  /** Without it, a person is asked, and nobody else gets further (RFC 26 rule 13). */
  readonly needed?: boolean;
  readonly help: string;
}
export type Options = Readonly<Record<string, Option>>;
type Values = Readonly<Record<string, string | boolean | undefined>>;

export interface CommandCall {
  /** The folder of the app, or of the new one. */
  readonly folder: string;
  readonly options: Values;
  /** The one behind the name of the command. */
  readonly word?: string;
  /** Whether a person is there, who can be asked. */
  readonly isPersonThere: boolean;
  /** Asks for a yes. Without a person there it is a no at once. */
  readonly agrees: (question: string) => Promise<boolean>;
  /** What a person types as the answer. Empty without a person, and if they went away. */
  readonly typed: (question: string) => Promise<string>;
  /** Says at once what a person has to know. With `--json` nobody hears it, so the result has to hold it too. */
  readonly warn: (problem: Parameters<typeof warningInWords>[0]) => void;
}

export interface Command<Result extends Json = Json> {
  /** One word or two, such as "migrate plan". */
  readonly name: string;
  /** For `--help`: what it does, and whether it is safe for the app of a stranger (RFC 26 rule 49). */
  readonly about: readonly string[];
  readonly options: Options;
  /** It runs until somebody stops it, so it has no one answer and takes no `--json` (RFC 26 rule 2). */
  readonly goesOn?: true;
  /** It makes a new app: the word behind its name is the folder, which this describes, and no app is looked for. */
  readonly makesApp?: string;
  /** It asks the database of the app, so it can take long, and gets a trace. */
  readonly usesDatabase?: true;
  /** What a word behind its name stands for, if there can be one. */
  readonly word?: string;
  run(call: CommandCall): Promise<CliAnswer<Result>>;
  /** The same as `result`, in lines for a person. `ok`: there is no problem. */
  inWords(result: Result, ok: boolean): readonly string[];
  /** What a person has to know besides. It goes to standard error, so standard output holds the answer alone. */
  note?(result: Result): string | undefined;
}

/** What every command takes, but for `json` where it goes on. */
export const common = {
  app: { type: "string", help: "The folder of the app, in place of the nearest one from here upwards" },
  help: { type: "boolean", help: "Show this text" },
  json: { type: "boolean", help: "Give the answer as one JSON object" },
} as const satisfies Options;

export function optionsOf({ options, goesOn, makesApp }: Command): Options {
  const { app, json, ...others } = common;
  return { ...options, ...(makesApp === undefined ? { app } : {}), ...others, ...(goesOn ? {} : { json }) };
}

export type Read =
  | {
      readonly ok: true;
      readonly command: Command | undefined;
      readonly options: Values;
      /** Of the new app, as it was typed. */
      readonly folder?: string;
      /** For a command that takes one. */
      readonly word?: string;
    }
  | { readonly ok: false; readonly problem: CliProblem };

const tokensOf = (args: readonly string[], options: Options) =>
  parseArgs({ args: [...args], options, strict: false, allowPositionals: true, tokens: true }).tokens;
type Token = ReturnType<typeof tokensOf>[number];

const wrong = (code: CliCode, message: string, fix: string): { ok: false; problem: CliProblem } => ({
  ok: false,
  problem: { code, where: ["command line"], message, fix },
});

/** Whether the answer has to be JSON. It is asked first, so that a wrong option is answered in the right form too. */
export function wantsJson(args: readonly string[], commands: readonly Command[]): boolean {
  const tokens = tokensOf(args, common);
  const [one, two] = wordsOf(tokens);
  const goesOn = commandOf(one?.value, two?.value, commands)?.goesOn;
  return !goesOn && tokens.some((token) => token.kind === "option" && token.name === "json");
}

type Word = Extract<Token, { kind: "positional" }>;

/** The first word that was typed, and the next one if it stands right behind it. */
function wordsOf(tokens: readonly Token[]): Word[] {
  const start = tokens.findIndex(({ kind }) => kind === "positional");
  return (start === -1 ? [] : tokens.slice(start, start + 2)).filter((token) => token.kind === "positional");
}

const commandOf = (one: string | undefined, two: string | undefined, commands: readonly Command[]) =>
  commands.find(({ name }) => name === `${one} ${two}`) ?? commands.find(({ name }) => name === one);

/** The first thing that is wrong with the options. No answer shows a value or a word too many: it can be a password. */
function wrongOption(tokens: readonly Token[], options: Options, help: string) {
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== "option") {
      continue;
    }
    const { name, value } = token;
    const [typed = ""] = token.rawName.split("=", 1); // In `--=x`, all of it counts as the name.
    const shown = quoted(typed);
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
  const [one, two] = wordsOf(typed);
  const before = one === undefined ? typed : typed.slice(0, typed.indexOf(one));
  const early = wrongOption(before, common, `write the command first. "${program} --help" names all.`);
  if (early !== undefined) {
    return early;
  }
  if (one === undefined) {
    const asksHelp = before.some((token) => token.kind === "option" && token.name === "help");
    const names = commands.map(({ name }) => name);
    return asksHelp ? { ok: true, command: undefined, options: { help: true } } : unknownCommand(undefined, "", names);
  }
  const both = two === undefined ? one.value : `${one.value} ${two.value}`;
  const command = commandOf(one.value, two?.value, commands);
  if (command === undefined) {
    return unknownCommand(
      one.value,
      both,
      commands.map(({ name }) => name),
    );
  }
  const rest = args.toSpliced(one.index, command.name.split(" ").length);
  const options = optionsOf(command);
  const help = `"${program} ${command.name} --help" names all options.`;
  const tokens = tokensOf(rest, options);
  const mistake = wrongOption(tokens, options, help);
  if (mistake !== undefined) {
    return mistake;
  }
  const words = tokens.filter((token) => token.kind === "positional").map(({ value }) => value);
  const [folder] = command.makesApp === undefined ? [] : words.splice(0, 1);
  const [word] = command.word === undefined ? [] : words.splice(0, 1);
  if (words.length > 0) {
    return wrong("cli.invalid_value", `There is a word too many after "${command.name}".`, help);
  }
  const { values } = parseArgs({ args: rest, options, strict: true, allowPositionals: true });
  return { ok: true, command, options: values, ...(folder ? { folder } : {}), ...(word ? { word } : {}) };
}
