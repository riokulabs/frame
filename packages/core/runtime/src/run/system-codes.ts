/** So a chain that leads back to itself ends too. */
const mostCauses = 5;

/** The codes that stand in an error and in its causes, such as `EADDRINUSE`. The error can be anything that code throws. */
export function codesIn(error: unknown): readonly string[] {
  const codes: string[] = [];
  let one = error;
  try {
    for (let level = 0; level <= mostCauses && typeof one === "object" && one !== null; level += 1) {
      const { code, cause }: { code?: unknown; cause?: unknown } = one;
      if (typeof code === "string") {
        codes.push(code);
      }
      one = cause;
    }
  } catch {} // A getter of its own.
  return codes;
}
