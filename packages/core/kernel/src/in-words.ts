// How a problem is printed for whoever loads or runs an app.

interface Problem {
  code: string;
  message: string;
  where: readonly string[];
  fix: string;
}

export function inWords({ code, message, where, fix }: Problem): string {
  const place = where.length === 0 ? "" : `  Where: ${where.join(", ")}\n`;
  return `error ${code}\n  ${message.replaceAll("\n", "\n  ")}\n${place}  Fix: ${fix}\n`;
}
