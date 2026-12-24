// How a problem is printed for whoever loads, checks or runs an app. It fits every kind of problem that we have.

/** The place in a schema file or a migration. */
export interface FilePlace {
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

/** Whoever makes a problem writes names in their safe form (RFC 8 rule 38). This is for one that was forgotten. */
const onOneLine = (text: string): string =>
  text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (found) =>
    Array.from({ length: found.length }, (_, at) => `\\u${found.charCodeAt(at).toString(16).padStart(4, "0")}`).join(
      "",
    ),
  );

/** Such as `csat: schema/survey.json: fields[1].name`. */
export const placeText = (at: string | FilePlace): string =>
  typeof at === "string" ? at : [at.plugin, at.file, at.place].filter(Boolean).join(": ");

function print(kind: "error" | "waiting" | "warning", { code, message, where, fix }: Problem): string {
  const places = where.map(placeText).filter((place) => place !== "");
  const lines = [
    `${kind} ${onOneLine(code)}`,
    ...message.split("\n").map((line) => `  ${onOneLine(line)}`),
    ...(places.length === 0 ? [] : [`  Where: ${onOneLine(places.join(", "))}`]),
    `  Fix: ${onOneLine(fix)}`,
  ];
  return `${lines.join("\n")}\n`;
}

export const inWords = (problem: Problem): string => print("error", problem);
/** For what may pass by itself. */
export const waitingInWords = (problem: Problem): string => print("waiting", problem);
export const warningInWords = (problem: Problem): string => print("warning", problem);
