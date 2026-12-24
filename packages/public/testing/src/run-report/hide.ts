// Takes the secrets out of what a report shows (RFC 33 rule 47).

export interface Hiding {
  /** Any part of the text that is one of them has the sign in its place. */
  text(text: string): string;
  /** The same in each text and each name of a JSON value, and for a number that is one of them. */
  value(value: unknown): unknown;
}

const sign = "[secret]";
/** A shorter one is hidden only where it is a whole value. Otherwise hardly a word of the report would be left. */
const shortest = 3;
/** So much of the beginning of one is hidden too, because a text may have been cut. */
const leastStart = 12;

/** Give the values as they are: a text that was changed first is found only in the usual forms. */
export function hiding(hidden: readonly string[]): Hiding {
  const whole = new Set(hidden.filter((text) => text !== ""));
  const forms = [...new Set([...whole].filter(({ length }) => length >= shortest).flatMap(formsOf))];

  const withSigns = (text: string) => {
    let result = "";
    let shownTo = 0;
    for (const [from, to] of forms.flatMap((form) => allPlacesOf(form, text)).sort(([a], [b]) => a - b)) {
      if (from >= shownTo) {
        result += text.slice(shownTo, from) + sign;
      }
      shownTo = Math.max(shownTo, to);
    }
    return result + text.slice(shownTo);
  };
  // A sign that stands there already stays as it is, also when one of them is a part of it.
  const inText = (text: string) => text.split(sign).map(withSigns).join(sign);

  const inValue = (value: unknown): unknown => {
    if (typeof value === "string" || typeof value === "number") {
      return whole.has(String(value)) ? sign : typeof value === "string" ? inText(value) : value;
    }
    if (Array.isArray(value)) {
      return value.map(inValue);
    }
    return typeof value === "object" && value !== null
      ? Object.fromEntries(Object.entries(value).map(([name, entry]) => [inText(name), inValue(entry)]))
      : value;
  };
  return { text: inText, value: inValue };
}

/** In an address, `%c3` and `%C3` are the same. */
const inOneCase = (text: string) => text.replace(/%[0-9a-f]{2}/gi, (sign) => sign.toUpperCase());

/** Both ways, because a secret may itself end in the middle of such a sign. */
const allPlacesOf = (form: string, text: string) => [
  ...placesOf(form, text),
  ...placesOf(inOneCase(form), inOneCase(text)),
];

/** From where to where it stands in the text, whole or from its beginning on. */
function placesOf(form: string, text: string): (readonly [from: number, to: number])[] {
  const start = form.slice(0, leastStart);
  const places: (readonly [number, number])[] = [];
  for (let from = text.indexOf(start); from !== -1; from = text.indexOf(start, from + 1)) {
    let length = start.length;
    while (length < form.length && text[from + length] === form[length]) {
      length += 1;
    }
    places.push([from, from + length]);
  }
  return places;
}

export const escaped = (text: string, which: RegExp) =>
  text.replace(which, (found) =>
    // Some have two units.
    found
      .split("")
      .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`)
      .join(""),
  );

/** In a path, and in a query, where a space is a `+`. Some programs also write `!` and its like as a number there. */
function inAddressOf(text: string): string[] {
  const inPath = encodeURIComponent(text);
  return [inPath, inPath.replaceAll("%20", "+"), new URLSearchParams([["", text]]).toString().slice(1)];
}

/** As it is, as a database keeps it, in JSON, as the framework shows a text, and in an address. */
function formsOf(text: string): string[] {
  return [text, text.normalize("NFC")].flatMap((one) => {
    const json = JSON.stringify(one).slice(1, -1);
    const inAddress = one.isWellFormed() ? inAddressOf(one) : [];
    return [one, json, escaped(json, /[^ -~]/g), escaped(one, /[^ -~]/g), escaped(one, /\p{Cc}/gu), ...inAddress];
  });
}
