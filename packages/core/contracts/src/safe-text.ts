// RFC 8 rules 38 to 40.
const plain = /^[ -~]{1,214}$/;
const longest = 216; // The longest plain text with its two quotation marks.

/** Shows a text from outside, such as a name in a manifest, so that it stays on its line and hides nothing. */
export function safeText(text: string): string {
  return plain.test(text) ? text : safeValue(text);
}

/** Shows a value from outside that is refused, always in its safe form: a text has quotation marks. */
export function safeValue(value: unknown): string {
  const safe = toJson(value).replace(/[^ -~]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return safe.length > longest ? `${safe.slice(0, longest)}...` : safe;
}

function toJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? `a value of the type ${typeof value}`;
  } catch {
    return `a value of the type ${typeof value}`; // It contains itself, for example.
  }
}
