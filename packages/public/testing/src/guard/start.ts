// Runs a file in a process that reaches nothing but its database, and starts no other program (RFC 33 rules 17 to 19).
import { spawn } from "node:child_process";
import { once } from "node:events";
import { extname } from "node:path";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import type { OutsideCall } from "./network.ts";

/** A plugin may need files and native add-ons, and the database needs the network, which `preload` closes. */
const permitted = ["--permission", "--allow-net", "--allow-fs-read=*", "--allow-fs-write=*", "--allow-addons"];
const preload = new URL(`preload${extname(import.meta.url)}`, import.meta.url).href;

export interface GuardedOptions {
  /** More for Node.js, before the file. */
  readonly flags?: readonly string[];
  /** Hears what the process writes to its file 3, line by line. That may be anything. */
  readonly hear?: (line: string) => void;
}

/** `outsideCalls` are complete when the process has ended. The environment names the setup, as for `testApp`. */
export function startGuarded(file: string, environment: NodeJS.ProcessEnv, { flags = [], hear }: GuardedOptions = {}) {
  const { NODE_OPTIONS: _, ...env } = environment; // It could permit what is refused here.
  const child = spawn(process.execPath, [...permitted, "--import", preload, ...flags, file], {
    ...{ env, stdio: ["ignore", "pipe", "pipe", "pipe"] },
  });
  const calls: OutsideCall[] = [];
  const lines = createInterface({ input: child.stdio[3] as Readable });
  lines.on("line", (line) => {
    calls.push(...callIn(line));
    hear?.(line);
  });
  const outsideCalls: Promise<readonly OutsideCall[]> = once(lines, "close").then(() => calls);
  return { child, outsideCalls };
}

/** The code under test can write there too, so a line may be anything. */
function callIn(line: string): readonly OutsideCall[] {
  try {
    const { what, place }: Partial<OutsideCall> = JSON.parse(line) ?? {};
    return typeof what === "string" && typeof place === "string" ? [{ what, place }] : [];
  } catch {
    return [];
  }
}
