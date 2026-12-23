// The first import of each `tests/*.container.ts`. Such a test may send signals, and outside its container these could
// reach every program of the computer. So nothing else in the file runs before this.
import { readFileSync } from "node:fs";

/** What started process 1. In the container that is the shell of test:container, which bears this mark. */
function firstProcess(): string[] {
  try {
    return readFileSync("/proc/1/cmdline", "utf8").split("\0");
  } catch {
    return [];
  }
}

// Not a variable of the environment: somebody could have set it, and it would not show whose processes these are.
if (!firstProcess().includes("container-test")) {
  throw new Error("This test runs only in a container. Start it with: node --run test:container");
}
