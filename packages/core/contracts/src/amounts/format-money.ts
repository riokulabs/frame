// Writes an amount for people. `Intl` takes the digits of a text one by one, and never as a number of JavaScript.

/** With more, `Intl` rounds. */
const mostPlaces = 100;
/** With more in front of the point, `Intl` writes "∞". */
const mostWhole = 308;

/** A language can come from whoever asks, so only some are kept, and no long ones. */
const mostKept = 100;
const mostCharacters = 100;
const kept = new Map<string, Intl.NumberFormat>();

/** `amount` is the text of a `Decimal`. No error shows it. */
export function formatMoney(amount: string, currency: string, language: string): string {
  const format = formatFor(currency, language);
  const [whole = "", places = ""] = amount.replace("-", "").split(".");
  if (whole.length > mostWhole || places.length > mostPlaces) {
    throw new RangeError("This amount has too many digits to be shown.");
  }
  return format.format(amount as Intl.StringNumericLiteral);
}

function formatFor(currency: string, language: string): Intl.NumberFormat {
  const key = `${currency} ${language}`;
  const found = typeof language === "string" ? kept.get(key) : undefined;
  if (found !== undefined) {
    return found;
  }
  if (!isThere(language)) {
    // `Intl` would take the language of the server without a word.
    throw new TypeError('Node.js does not have this language. Write one such as "en" or "de-AT", with a hyphen.');
  }
  const made = new Intl.NumberFormat(language, { style: "currency", currency, maximumFractionDigits: mostPlaces });
  const [oldest] = kept.size >= mostKept ? kept.keys() : [];
  if (oldest !== undefined) {
    kept.delete(oldest);
  }
  kept.set(key, made);
  return made;
}

function isThere(language: unknown): boolean {
  if (typeof language !== "string" || language.length > mostCharacters) {
    return false;
  }
  try {
    return Intl.NumberFormat.supportedLocalesOf(language).length > 0;
  } catch {
    return false; // This is no name of a language at all.
  }
}
