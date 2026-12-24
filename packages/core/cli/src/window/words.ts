// Says in words what the app told the window (RFC 54 rules 10 and 43).
import { safeText, type WindowEvent } from "@unpublished/contracts";
import { runningInWords } from "@unpublished/runtime";

/** For one of the outputs of the window. */
export interface Said {
  readonly output: 1 | 2;
  readonly text: string;
}

type Values = NonNullable<WindowEvent["values"]>;
const textOf = (value: Values[string] | undefined) => safeText(String(value));

const words: Readonly<Record<string, (values: Values, app: string) => string>> = {
  "app.running": ({ address, milliseconds }, app) =>
    runningInWords(app, { address: String(address), milliseconds: Number(milliseconds) }),
  "window.link": ({ link }) =>
    `This app runs in development. It answers only this computer, and only through this link:\n  ${textOf(link)}\n`,
  "log.missing": ({ dropped, seconds }) =>
    `Of what the app told this window, ${textOf(dropped)} lines are missing. The first of them came ${textOf(seconds)} seconds ago.\n`,
};

/** `app` is its name. An event without words of its own is shown by its name. */
export function inWordsOf({ event, values = {} }: WindowEvent, app: string): Said {
  const say = Object.hasOwn(words, event) ? words[event] : undefined;
  return { output: event === "app.running" ? 1 : 2, text: say?.(values, app) ?? `${safeText(event)}\n` };
}
