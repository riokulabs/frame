// Makes the pages in site/reference/ from the lists in the code and the texts that people have written for them.

/** One row: what the code says of it. Its words come from the texts. */
export interface Entry {
  readonly name: string;
  readonly cells: readonly string[];
}
export interface CommandEntry {
  readonly name: string;
  readonly about: readonly string[];
  readonly usage: string;
  readonly options: readonly Entry[];
}
export interface Lists {
  readonly settings: readonly Entry[];
  readonly commands: readonly CommandEntry[];
  readonly events: readonly Entry[];
  readonly types: readonly Entry[];
}
/** The content of each file in texts/, by its name without the end. */
export type Texts = Readonly<Record<keyof Lists, string>>;
export interface Made {
  /** By the path below site/reference/. */
  readonly pages: ReadonlyMap<string, string>;
  readonly problems: readonly string[];
}

/** The part before the first name is the beginning of the page. */
interface Written {
  readonly start: string;
  readonly byName: ReadonlyMap<string, string>;
}

/** A line such as `## port` begins the text for `port`. What stands before the line `---` begins the page. */
export function readText(text: string): Written {
  const [start = "", rest = ""] = text.split(/^---$/mu);
  const [, ...parts] = rest.split(/^## /mu);
  return {
    start: start.trim(),
    byName: new Map(
      parts.map((part) => {
        const [name = "", ...lines] = part.split("\n");
        return [name.trim(), lines.join("\n").trim()];
      }),
    ),
  };
}

const kinds: Readonly<Record<keyof Lists, string>> = {
  settings: "setting",
  commands: "command",
  events: "log event",
  types: "type of a field",
};

export function makePages(lists: Lists, texts: Texts): Made {
  const written = {
    settings: readText(texts.settings),
    commands: readText(texts.commands),
    events: readText(texts.events),
    types: readText(texts.types),
  };
  const pages = new Map([
    ["settings.md", tableOf(lists.settings, written.settings, ["Setting", "Variable", "Values", "Default"])],
    ["log-events.md", tableOf(lists.events, written.events, ["Event", "Level", "Values"])],
    ["field-types.md", tableOf(lists.types, written.types, ["Type", "Needed", "Optional"])],
    ["cli/all.md", overview(lists.commands, written.commands)],
    ...commandPages(lists.commands, written.commands),
  ]);
  const problems = [
    ...(Object.keys(kinds) as (keyof Lists)[]).flatMap((list) => withoutPartner(list, lists[list], written[list])),
    ...[...pages].flatMap(([path, page]) => ownWords(path, page)),
  ];
  return { pages, problems };
}

/** A command needs no text: it describes itself. */
function withoutPartner(
  list: keyof Lists,
  entries: readonly { readonly name: string }[],
  { byName }: Written,
): string[] {
  const file = `scripts/reference/texts/${list}.md`;
  const names = new Set(entries.map(({ name }) => name));
  const silent = list === "commands" ? [] : [...names].filter((name) => (byName.get(name) ?? "") === "");
  return [
    ...silent.map(
      (name) => `The ${kinds[list]} ${name} has no description. Write one in ${file}, below a line "## ${name}".`,
    ),
    ...[...byName.keys()]
      .filter((name) => !names.has(name))
      .map(
        (name) =>
          `${file} describes ${name}, and the code has no such ${kinds[list]}. Give it the new name, or take it out.`,
      ),
  ];
}

/** What only those who work on the framework know. */
const inside = /\bRFC\b|\brules? \d|\bS-\d{3}\b|\bFR-\d/u;
const ownWords = (path: string, page: string): string[] =>
  page.split("\n").flatMap((line, index) => {
    const [word] = inside.exec(line) ?? [];
    return word === undefined
      ? []
      : [
          `site/reference/${path}:${index + 1} says "${word}", which no reader knows. Say it in other words, where the text comes from.`,
        ];
  });

const made =
  "<!-- Made from the code by: node scripts/reference/write.ts. Change the code or scripts/reference/texts/, and run it. -->";

function tableOf(entries: readonly Entry[], { start, byName }: Written, heads: readonly string[]): string {
  const rows = entries.map(({ name, cells }) => [`\`${name}\``, ...cells, oneLine(byName.get(name) ?? "")]);
  return `${made}\n\n${start}\n\n${table([[...heads, "What it is"], ...rows])}\n`;
}
const oneLine = (text: string) => text.replaceAll(/\s*\n\s*/gu, " ");

const wordOf = (name: string) => name.split(" ")[0] ?? name;

function overview(commands: readonly CommandEntry[], { start }: Written): string {
  const rows = commands.map(({ name, about: [first = ""] }) => [`[\`fw-dev ${name}\`](./${wordOf(name)}.md)`, first]);
  return `${made}\n\n${start}\n\n${table([["Command", "What it does"], ...rows])}\n`;
}

/** The commands with the same first word share a page. */
function commandPages(commands: readonly CommandEntry[], { byName }: Written): [string, string][] {
  const byWord = Map.groupBy(commands, ({ name }) => wordOf(name));
  return [...byWord].map(([word, all]) => {
    const parts = all.map(({ name, about, usage, options }) => {
      const [first = "", ...others] = about;
      const rows = options.map((option) => [`\`${option.name}\``, ...option.cells]);
      return [
        `## ${name}`,
        `${first}.`,
        `\`\`\`sh\n${usage}\n\`\`\``,
        ...(others.length === 0 ? [] : [others.join(" ")]),
        table([["Option", "Needed", "What it does"], ...rows]),
        byName.get(name) ?? "",
      ];
    });
    const back = "## Related\n\n- [All commands](./all.md), exit codes and `--json`";
    return [
      `cli/${word}.md`,
      `${[made, `# fw-dev ${word}`, ...parts.flat(), back].filter((part) => part !== "").join("\n\n")}\n`,
    ];
  });
}

/** With columns of one width, as the formatter wants them. */
function table(rows: readonly (readonly string[])[]): string {
  const shown = rows.map((row) => row.map((cell) => cell.replaceAll("|", "\\|")));
  const widths = (shown[0] ?? []).map((_, column) => Math.max(3, ...shown.map((row) => (row[column] ?? "").length)));
  const lineOf = (cells: readonly string[], fill = " ") =>
    `| ${widths.map((width, column) => (cells[column] ?? "").padEnd(width, fill)).join(" | ")} |`;
  const [head = [], ...others] = shown;
  return [lineOf(head), lineOf([], "-"), ...others.map((row) => lineOf(row))].join("\n");
}
