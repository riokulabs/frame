// The reporter of Node.js for a file with tests of an author. It tells how each test ended, and that all are over.
import type { TestEvent } from "node:test/reporters";
import { isNotRun, tell } from "./tell.ts";
import { begun, ended, over } from "./whole.ts";

interface Known {
  readonly name: string;
  readonly parent: number | undefined;
}

/** What the test threw. Node.js puts an error of its own around it. */
function textOf(error: unknown): string {
  try {
    const { cause = error } = error as { cause?: unknown };
    return cause instanceof Error ? cause.message : String(cause);
  } catch {
    return "an error that cannot be shown";
  }
}

type Ended = Extract<TestEvent, { type: "test:pass" | "test:fail" }>;

function tellEnd({ type, data }: Ended, test: string): void {
  const error = type === "test:fail" ? data.details.error : undefined;
  // One that failed because of a test inside it. That one is told for itself.
  const isInside = (error as { failureType?: unknown } | undefined)?.failureType === "subtestsFailed";
  if (isInside || isNotRun(error)) {
    return;
  }
  const state =
    data.skip !== undefined ? "skipped" : data.todo !== undefined ? "todo" : type === "test:pass" ? "passed" : "failed";
  if (state === "failed" || data.details.type !== "suite") {
    tell({ test, state, ...(state === "failed" && { error: textOf(error) }) });
  }
}

// biome-ignore lint/style/noDefaultExport: Node.js takes a reporter only from there.
export default async function* report(source: AsyncIterable<TestEvent>): AsyncGenerator<string> {
  const known = new Map<number, Known>();
  const fullName = (id: number | undefined): string => {
    const one = id === undefined ? undefined : known.get(id);
    return one === undefined ? "" : [fullName(one.parent), one.name].filter((name) => name !== "").join(" > ");
  };
  for await (const event of source) {
    if (event.type === "test:enqueue") {
      known.set(event.data.testId, { name: event.data.name, parent: event.data.parentId });
      begun();
    } else if (event.type === "test:complete") {
      ended();
    } else if (event.type === "test:pass" || event.type === "test:fail") {
      tellEnd(event, fullName(event.data.testId));
    } else if (event.type === "test:summary") {
      if (over()) {
        tell({ over: true });
      }
    }
  }
  yield "";
}
