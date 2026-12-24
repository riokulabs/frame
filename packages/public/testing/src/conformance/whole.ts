// When the tests of a file are over. Node.js ends a run when nothing keeps the process any more, but a timer that a test
// left would keep it. Its flag for that, `--test-force-exit`, also ends a file that is still loading, and nobody hears of
// the tests that would follow.
let isLoaded = false;
let isOver = false;
let open = 0;
let wait: NodeJS.Timeout | undefined;

function endSoon(): void {
  clearTimeout(wait);
  if (isLoaded && open === 0 && !isOver) {
    wait = setTimeout(() => process.emit("beforeExit", 0), 200).unref();
  }
}
/** The whole file is loaded, also what it waits for at its top. */
export function loaded(): void {
  isLoaded = true;
  endSoon();
}
export function begun(): void {
  open += 1;
}
export function ended(): void {
  open -= 1;
  endSoon();
}
/** The run has ended. Says whether the file was loaded by then. */
export function over(): boolean {
  isOver = true;
  setTimeout(() => process.exit(), 200).unref(); // Only if something still keeps it.
  return isLoaded;
}
