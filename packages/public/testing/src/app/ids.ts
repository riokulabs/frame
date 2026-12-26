// The IDs of an app under test: the same in each run (RFC 33 rule 12).
import type { TestClock } from "./clock.ts";

export interface TestIds {
  /** The ID of a new workspace. Without a number, it gets the next one. */
  workspace(number?: number): string;
  /** Called once for each request, when the request is called. What it gives makes the IDs of this request. */
  newIds(workspaceId: string): () => string;
}

/** How many of the 74 bits that version 7 leaves free each number has. */
const bits = { workspace: 20, request: 32, counter: 22 };

function placed(number: number, size: number): bigint {
  if (number >= 2 ** size) {
    throw new RangeError(`A test has room for ${2 ** size - 1} workspaces, requests or IDs of one kind, and no more.`);
  }
  return BigInt(number);
}

function idOf(time: string, workspace: number, request: number, counter: number): string {
  const free =
    (placed(workspace, bits.workspace) << BigInt(bits.request + bits.counter)) |
    (placed(request, bits.request) << BigInt(bits.counter)) |
    placed(counter, bits.counter);
  // Version 7 has no time before 1970. The numbers alone keep such IDs apart.
  const milliseconds = BigInt(Math.max(0, Date.parse(time)));
  const value = (milliseconds << 80n) | (7n << 76n) | ((free >> 62n) << 64n) | (2n << 62n) | (free & (2n ** 62n - 1n));
  return value
    .toString(16)
    .padStart(32, "0")
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

/**
 * Whether the kit made it. One made by chance has a small workspace and a small request once in a hundred million. For an ID
 * of the 1024th workspace it says no, and then the ID is only compared by its place.
 */
export function isTestId(id: string): boolean {
  const value = BigInt(`0x${id.replaceAll("-", "")}`);
  const free = (((value >> 64n) & 0xfffn) << 62n) | (value & (2n ** 62n - 1n));
  const workspace = free >> BigInt(bits.request + bits.counter);
  const request = (free >> BigInt(bits.counter)) & (2n ** BigInt(bits.request) - 1n);
  return ((value >> 76n) & 15n) === 7n && workspace > 0n && workspace < 1024n && request < 65_536n;
}

export function testIds(clock: Pick<TestClock, "now">): TestIds {
  const known = new Map<string, { readonly number: number; requests: number }>();
  let last = 0;
  return {
    workspace(number = last + 1) {
      const id = idOf(clock.now, number, 0, 0);
      last = Math.max(last, number);
      known.set(id, { number, requests: 0 });
      return id;
    },
    newIds(workspaceId) {
      const workspace = known.get(workspaceId);
      if (workspace === undefined) {
        throw new Error("This workspace was not made by the app of this test.");
      }
      workspace.requests += 1;
      const [time, request] = [clock.now, workspace.requests];
      let counter = 0;
      return () => {
        const id = idOf(time, workspace.number, request, counter);
        counter += 1;
        return id;
      };
    },
  };
}
