/** Turns an error into one line. For a missing file it says how to get it back. */
export function explain(error: unknown): string {
  const { code, path, message } = error as NodeJS.ErrnoException;
  const file = path?.split("/").at(-1);
  return code === "ENOENT" && file !== undefined
    ? `${file} is missing. Bring it back: git restore --source=HEAD ${file}`
    : message.trim();
}

export interface Result {
  /** Each one names the place and how to fix it. None means that the check passed. */
  problems: string[];
  /** What was looked at. */
  note: string;
  /** What somebody should look at, and what is still allowed. */
  hints?: string[];
}
