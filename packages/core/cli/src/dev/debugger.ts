// The debugger of an app that `dev` runs. Two processes cannot have its port at once, so the old app gives it to the new one.
import inspector from "node:inspector";

/** Closes the port of the debugger, and gives how to open the same one again. Nothing if nobody asked for a debugger. */
export function closeDebugger(): (() => void) | undefined {
  const url = inspector.url();
  if (url === undefined) {
    return undefined;
  }
  const { hostname, port } = new URL(url);
  inspector.close();
  return () => inspector.open(Number(port), hostname.replace(/^\[|\]$/g, ""));
}
