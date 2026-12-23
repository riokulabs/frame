// What `--help` shows (RFC 26 rules 2 and 49). It reads nothing of an app.
import { type Command, common, type Options } from "./options.ts";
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
  const all: Options = { ...command.options, ...common };
  const options = Object.entries(all);
  return [
    `Usage: ${program} ${command.name} [options]`,
    "",
    ...command.about,
    "",
    "Options:",
    ...inColumns(options.map(([name, { type, help }]) => [`--${name}${type === "string" ? " <value>" : ""}`, help])),
  ];
}

function inColumns(rows: readonly (readonly [string, string])[]): string[] {
  const width = Math.max(...rows.map(([first]) => first.length));
  return rows.map(([first, second]) => `  ${first.padEnd(width)}  ${second}`);
}
