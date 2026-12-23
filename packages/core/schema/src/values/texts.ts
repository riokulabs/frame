// Values that are texts of any content (RFC 14 rules 45 and 62).

const longest = 1_000_000; // bytes, for the type "text"
const tooManyMarks = /\p{M}{31}/u;

/**
 * What a text has to be before it may be brought into the form NFC. Without the limit on marks, that takes minutes
 * for a prepared text of 500 KB, and nothing else runs meanwhile.
 */
function unfit(value: string): string | undefined {
  if (value.includes("\u0000")) {
    return "a text without the character U+0000";
  }
  if (!value.isWellFormed()) {
    return "a text without half of a surrogate pair";
  }
  return tooManyMarks.test(value) ? "a text with at most 30 combining marks in a row" : undefined;
}

export function checkString(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") {
    return "a text";
  }
  const fault = unfit(value);
  if (fault !== undefined) {
    return fault;
  }
  const { characters } = sizeOf(value.normalize("NFC"));
  return characters > max ? `a text of at most ${max} ${max === 1 ? "character" : "characters"}` : undefined;
}

export function checkText(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return "a text";
  }
  const fault = unfit(value);
  if (fault !== undefined) {
    return fault;
  }
  const { bytes } = sizeOf(value.normalize("NFC"));
  return bytes > longest ? `a text of at most ${longest} bytes` : undefined;
}

/** Counts Unicode characters, and bytes in UTF-8. The text has no half of a surrogate pair. */
function sizeOf(text: string): { characters: number; bytes: number } {
  let characters = 0;
  let bytes = 0;
  for (let at = 0; at < text.length; at += 1) {
    const point = text.codePointAt(at) ?? 0;
    characters += 1;
    if (point > 0xffff) {
      bytes += 4;
      at += 1; // Its second half.
    } else {
      bytes += point > 0x7ff ? 3 : point > 0x7f ? 2 : 1;
    }
  }
  return { characters, bytes };
}
