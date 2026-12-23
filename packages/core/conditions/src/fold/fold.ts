// The form of a text in which capital letters and accents do not count (RFC 40 rules 27 and 28).
import { letters } from "./fold-1.generated.ts";

/** The number of the table. Folded texts are stored, so another table gets another number. */
export const foldNumber = 1;

const small = new Map(letters.split(" ").map((pair) => Array.from(pair) as [letter: string, small: string]));

/** An accent, or another sign that belongs to the letter before it. */
const isSign = (character: string) => character >= "\u0300" && character <= "\u036f";

/** Folding twice changes nothing. That is why the end needs NFC again: without a sign, its neighbors can join. */
export const fold = (text: string): string =>
  Array.from(text.normalize("NFC"), (character) => (isSign(character) ? "" : (small.get(character) ?? character)))
    .join("")
    .normalize("NFC");
