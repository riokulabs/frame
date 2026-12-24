// Takes the text of an issue or a pull request apart. It comes from anybody, so nothing in it is ever trusted or run.

/** Without what only the writer saw in the form. */
const withoutComments = (text: string) => text.replaceAll(/<!--[\s\S]*?(?:-->|$)/gu, "");

/** Says of each line, one after another, whether it stands in a block of code or begins or ends one. */
function codeReader(): (line: string) => boolean {
  let open: string | undefined;
  return (line) => {
    const [, mark] = /^ {0,3}(`{3,}|~{3,})/u.exec(line) ?? [];
    if (mark === undefined) {
      return open !== undefined;
    }
    open = open === undefined ? mark : mark.startsWith(open) ? undefined : open;
    return true;
  };
}

function headingOf(line: string): string | undefined {
  const [, heading, bold] = /^(?:#{2,3} (.+)|\*\*([^*]+)\*\*)$/u.exec(line.trim()) ?? [];
  return (heading ?? bold)?.trim();
}

/** Each heading with the text below it. A heading that stands twice counts once, with its first text. */
export function partsOf(body: string | null): Map<string, string> {
  const parts = new Map<string, string[]>();
  const isCode = codeReader();
  let current: string[] = [];
  for (const line of withoutComments(body ?? "").split(/\r\n|\r|\n/u)) {
    // A log can hold lines that look like a heading.
    const heading = isCode(line) ? undefined : headingOf(line);
    if (heading === undefined) {
      current.push(line);
      continue;
    }
    current = [];
    if (!parts.has(heading)) {
      parts.set(heading, current);
    }
  }
  return new Map([...parts].map(([name, lines]) => [name, lines.join("\n").trim()]));
}

/** GitHub writes the second into a field of a form that was left empty. */
export const isEmpty = (part: string | undefined): boolean =>
  part === undefined || ["", "_No response_"].includes(part);

/** The numbers of issues in this repository. One of another repository, such as `kite/frame#3`, is none of ours. */
export const numbersIn = (text: string): number[] => [
  ...new Set([...text.matchAll(/(?<![\w/&])#([1-9]\d{0,8})(?!\w)/gu)].map(([, number]) => Number(number))),
];

/** Text of somebody else inside a comment of ours: as code, so that it links to nothing and calls nobody. */
export const asCode = (text: string): string =>
  `\`${text
    .replaceAll(/[`\p{Cc}]/gu, " ")
    .trim()
    .slice(0, 300)}\``;
