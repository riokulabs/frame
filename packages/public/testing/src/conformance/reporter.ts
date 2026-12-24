// The reporter of Node.js for a file with tests of an author. It tells how each test ended, and that all are over.
import type { TestEvent } from "node:test/reporters";
import { tell } from "./tell.ts";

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

// biome-ignore lint/style/noDefaultExport: Node.js takes a reporter only from there.
export default async function* report(source: AsyncIterable<TestEvent>): AsyncGenerator<string> {
  const known = new Map<number, Known>();
  const fullName = (id: number | undefined): string => {
    const one = id === undefined ? undefined : known.get(id);
    return one === undefined ? "" : [fullName(one.parent), one.name].filter((name) => name !== "").join(" > ");
  };
  for await (const { type, data } of source) {
    if (type === "test:enqueue") {
      known.set(data.testId, { name: data.name, parent: data.parentId });
    } else if (type === "test:pass" || type === "test:fail") {
      const state =
        data.skip !== undefined
          ? "skipped"
          : data.todo !== undefined
            ? "todo"
            : type === "test:pass"
              ? "passed"
              : "failed";
      const error = type === "test:fail" ? data.details.error : undefined;
      // One that failed because of a test inside it. That one is told for itself.
      const isOwn = (error as { failureType?: unknown } | undefined)?.failureType !== "subtestsFailed";
      if (isOwn && (state === "failed" || data.details.type !== "suite")) {
        tell({ test: fullName(data.testId), state, ...(state === "failed" && { error: textOf(error) }) });
      }
    } else if (type === "test:summary") {
      tell({ over: true });
    }
  }
  yield "";
}
