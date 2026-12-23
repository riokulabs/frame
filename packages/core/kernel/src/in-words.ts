// How a problem is printed for whoever loads, checks or runs an app. It fits every kind of problem that we have.

/** The place in a schema file or a migration. */
interface FilePlace {
  readonly plugin?: string;
  readonly file?: string;
  readonly place?: string;
}

interface Problem {
  readonly code: string;
  readonly message: string;
  readonly where: readonly (string | FilePlace)[];
  readonly fix: string;
}

const placeText = (at: string | FilePlace): string =>
  typeof at === "string" ? at : [at.plugin, at.file, at.place].filter(Boolean).join(": ");

export function inWords({ code, message, where, fix }: Problem): string {
  const places = where.map(placeText).filter((place) => place !== "");
  const line = places.length === 0 ? "" : `  Where: ${places.join(", ")}\n`;
  return `error ${code}\n  ${message.replaceAll("\n", "\n  ")}\n${line}  Fix: ${fix}\n`;
}
