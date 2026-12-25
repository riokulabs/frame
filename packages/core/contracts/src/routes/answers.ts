// What a route can return beside a plain value. Nothing here checks anything: that happens when the answer is sent.
// Each is an object of a class, so nothing that came in a body can look like one.

/** Text of a page, in which every value was escaped. */
export class Html {
  readonly markup: string;

  constructor(markup: string) {
    this.markup = markup;
  }

  /** Inside of an object, it is a text. */
  toJSON(): string {
    return this.markup;
  }
}

const escapes: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function markupOf(value: unknown): string {
  if (value instanceof Html) {
    return value.markup;
  }
  if (Array.isArray(value)) {
    return value.map(markupOf).join("");
  }
  return value === undefined || value === null ? "" : String(value).replace(/[&<>"']/gu, (sign) => escapes[sign] ?? "");
}

/**
 * A page or a part of one: html`<p title="${title}">${text}</p>`. Each value is escaped, for a text and for an attribute
 * in quotes. Another `html` stays as it is, a list is written one after another, and `undefined` and `null` give nothing.
 */
export const html = (parts: TemplateStringsArray, ...values: readonly unknown[]): Html =>
  new Html(parts.map((part, index) => part + markupOf(values[index])).join(""));

export interface ReplyOptions {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string | readonly string[]>>;
}
export class Reply {
  readonly value: unknown;
  readonly options: ReplyOptions;

  constructor(value: unknown, options: ReplyOptions) {
    this.value = value;
    this.options = options;
  }
}
/** The value as a route sends it, with another status or with more headers. */
export const reply = (value: unknown, options: ReplyOptions = {}): Reply => new Reply(value, options);

export interface RedirectOptions {
  /** 303 without it: the browser then asks with GET. */
  readonly status?: 301 | 302 | 303 | 307 | 308;
  /** The address is one of another website. Never pass one that came with the request. */
  readonly outside?: boolean;
}
export class Redirect {
  readonly to: string;
  readonly options: RedirectOptions;

  constructor(to: string, options: RedirectOptions) {
    this.to = to;
    this.options = options;
  }
}
/** Sends the browser to a path of the app, such as "/projects/7". */
export const redirect = (to: string, options: RedirectOptions = {}): Redirect => new Redirect(to, options);
