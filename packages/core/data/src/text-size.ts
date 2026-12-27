// How large a text is in an answer.

/** What JSON writes in another way: a quote, a backslash and control characters. */
const written = /["\\\p{Cc}]/u;

/** Its bytes in JSON as UTF-8, without the quotes around it. */
export const bytesInJson = (text: string): number =>
  written.test(text) ? Buffer.byteLength(JSON.stringify(text)) - 2 : Buffer.byteLength(text);
