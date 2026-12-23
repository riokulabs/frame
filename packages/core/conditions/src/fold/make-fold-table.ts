// Makes the text of fold-1.generated.ts from the Unicode of Node.js, which was 17 (RFC 40 rule 28).
// This writes it to standard output, in the folder of the package:
// node -e "import('./src/fold/make-fold-table.ts').then((made) => process.stdout.write(made.makeFoldTable()))"

const lastCharacter = 0x10ffff;
const longestLine = 110;
const signs = /[\u0300-\u036f]/gu;

const withoutSigns = (letter: string) => letter.normalize("NFD").replace(signs, "").normalize("NFC");

/** The letter itself if it stays. */
const smallOf = (letter: string) => (letter === "ς" ? "σ" : withoutSigns(letter.toLowerCase()));

/** So that the sign in "≠" stays. */
const hasBothForms = (character: string) =>
  character.toLowerCase() !== character || character.toUpperCase() !== character;

/** Each letter that changes, with what it becomes behind it. A text in NFC has no other letters. */
function changedLetters(): string[] {
  return Array.from({ length: lastCharacter + 1 }, (_, code) => String.fromCodePoint(code))
    .filter((character) => hasBothForms(character) && character.normalize("NFC") === character)
    .filter((letter) => letter.replace(signs, "") !== "" && smallOf(letter) !== letter)
    .map((letter) => `${letter}${smallOf(letter)}`);
}

export function makeFoldTable(): string {
  const lines: string[] = [];
  for (const pair of changedLetters()) {
    const last = lines.at(-1);
    if (last === undefined || last.length + pair.length >= longestLine) {
      lines.push(pair);
    } else {
      lines[lines.length - 1] = `${last} ${pair}`;
    }
  }
  return `// Made by make-fold-table.ts from Unicode 17. It never changes, because folded texts are stored (RFC 40 rule 28).

/** Each letter that changes, and behind it the one that it becomes. */
export const letters = [
${lines.map((line) => `  "${line}",\n`).join("")}].join(" ");
`;
}
