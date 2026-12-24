// Takes the text of an issue or a pull request apart. It comes from anybody, so nothing in it is ever trusted or run.

/** Without what only the writer saw in the form. */
export const withoutComments = (text: string): string => text.replaceAll(/<!--[\s\S]*?(?:-->|$)/gu, "");

const [hashed, bold] = [/^#{2,3} (.+)$/u, /^\*\*([^*]+)\*\*$/u];
const nameIn = (line: string, form: RegExp) => form.exec(line.trim())?.[1]?.trim() ?? "";

/**
 * The places of the lines in blocks of code. One that is never closed is a slip, and hides nothing. The same for one that
 * goes on beyond a heading of the form: GitHub writes that with an empty line on both sides.
 */
function placesOfCode(lines: readonly string[], known: ReadonlySet<string>): ReadonlySet<number> {
  const marks = lines.map((line) => /^ {0,3}(`{3,}|~{3,})/u.exec(line)?.[1]);
  const isOfForm = (place: number) =>
    known.has(nameIn(lines[place] ?? "", hashed)) && lines[place - 1] === "" && lines[place + 1] === "";
  const places = new Set<number>();
  for (let at = 0; at < lines.length; at += 1) {
    const mark = marks[at];
    if (mark === undefined) {
      continue;
    }
    let end = at + 1;
    while (end < lines.length && !marks[end]?.startsWith(mark) && !isOfForm(end)) {
      end += 1;
    }
    for (; end < lines.length && !isOfForm(end) && at < end; at += 1) {
      places.add(at);
    }
  }
  return places;
}

/**
 * Each of these headings with the text below it. Any other heading is a part of an answer: people order what they write. One
 * that stands twice counts once, with its first text.
 */
export function partsOf(body: string | null, known: ReadonlySet<string>): Map<string, string> {
  const lines = withoutComments(body ?? "").split(/\r\n|\r|\n/u);
  const code = placesOfCode(lines, known); // A log can hold lines that look like a heading.
  const headingsLike = (form: RegExp) =>
    lines.map((line, place) => {
      const name = nameIn(line, form);
      return !code.has(place) && known.has(name) ? name : undefined;
    });
  // Older issues have bold ones. Beside those of a form, a bold line is only text.
  const fromForm = headingsLike(hashed);
  const headings = fromForm.some((name) => name !== undefined) ? fromForm : headingsLike(bold);
  const parts = new Map<string, string[]>();
  let current: string[] = [];
  for (const [place, line] of lines.entries()) {
    const heading = headings[place];
    if (heading === undefined) {
      current.push(line);
      continue;
    }
    current = [];
    if (!parts.has(heading)) {
      parts.set(heading, current);
    }
  }
  return new Map([...parts].map(([name, own]) => [name, own.join("\n").trim()]));
}

/** Up to the first heading of any kind. */
export const beforeHeading = (part: string): string => part.split(/^(?:#{1,6} |\*\*[^*]+\*\*$)/mu, 1)[0] ?? "";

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
