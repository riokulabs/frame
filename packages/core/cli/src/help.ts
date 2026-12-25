// What `--help` shows (RFC 26 rules 2 and 49). It reads nothing of an app.
import { type Command, optionsOf } from "./options.ts";
import { program } from "./program.ts";

/** Without a command, all of them. */
export function helpLines(command: Command | undefined, commands: readonly Command[]): string[] {
  if (command === undefined) {
    return [
      `Usage: ${program} <command> [options]`,
      "",
      "Commands:",
      ...inColumns(commands.map(({ name, about: [first = ""] }) => [name, first])),
      "",
      `"${program} <command> --help" says more about one.`,
    ];
  }
  const options = Object.entries(optionsOf(command));
  return [
    `Usage: ${program} ${command.name}${wordOf(command)} [options]`,
    "",
    ...command.about,
    "",
    "Options:",
    ...inColumns(options.map(([name, { type, help }]) => [`--${name}${type === "string" ? " <value>" : ""}`, help])),
  ];
}

const wordOf = ({ makesApp, word }: Command): string =>
  makesApp !== undefined ? " <folder>" : word === undefined ? "" : ` [<${word}>]`;

function inColumns(rows: readonly (readonly [string, string])[]): string[] {
  const width = Math.max(...rows.map(([first]) => first.length));
  return rows.map(([first, second]) => `  ${first.padEnd(width)}  ${second}`);
}
