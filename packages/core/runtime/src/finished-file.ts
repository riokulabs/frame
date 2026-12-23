// A file that nobody ever reads half written.
import { randomBytes } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";

/** Such as `EACCES`. The rest of what the system says can hold paths. An error of our own has only its message. */
export const codeOf = (error: unknown): string =>
  String((error as NodeJS.ErrnoException).code ?? (error as Error).message);

/** Gives `put` a finished file beside `path`, under a name of its own. What `put` leaves there is taken away. */
export async function withFile(
  path: string,
  { text, mode }: { readonly text: string; readonly mode?: number },
  put: (finished: string) => Promise<void>,
): Promise<void> {
  const finished = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(finished, text, { flag: "wx", flush: true, ...(mode === undefined ? {} : { mode }) });
    await put(finished);
  } finally {
    await rm(finished, { force: true });
  }
}
