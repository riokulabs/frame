// The trace of a command such as `migrate expand`, for the tool of whoever runs the app.
import { randomBytes } from "node:crypto";
import type { LoadedApp, TelemetryStart } from "@unpublished/contracts";
import { inTrace, Trace } from "@unpublished/database";
import { loadTelemetry, type TelemetryProblem } from "../observe/observe.ts";
import { releaseOf } from "./release.ts";

const longestToSendMs = 1_000;
/** A command is over before anybody could look at its numbers. */
const noNumbers: TelemetryStart["numbers"] = {
  kinds: {} as TelemetryStart["numbers"]["kinds"],
  onSent() {},
};

/**
 * Runs it, and sends its trace if somebody has set an address. `codeOf` gives the code of its first problem. The command never fails
 * because of its trace: `warn` hears what is wrong with that.
 */
export async function runTraced<Answer>(
  { name, telemetry, ...app }: Pick<LoadedApp, "telemetry" | "config" | "core" | "folder"> & { readonly name: string },
  run: () => Promise<Answer>,
  codeOf: (answer: Answer) => string | undefined,
  warn: (problem: TelemetryProblem) => void,
): Promise<Answer> {
  const toTraces = telemetry && { warnings: [], ...(telemetry.traces && { traces: telemetry.traces }) };
  const { release } = await releaseOf(app.folder, "development");
  const found = await loadTelemetry(
    { ...app, ...(toTraces && { telemetry: toTraces }) },
    { release, numbers: noNumbers, traces: { onSent() {} } },
  );
  if (!found.ok) {
    warn(found.problem);
  }
  const sender = found.ok ? found.telemetry : undefined;
  if (sender === undefined) {
    return run();
  }
  const trace = new Trace({ kind: "command", name });
  let failed: string | undefined = "error";
  try {
    const answer = await inTrace(trace, run);
    failed = codeOf(answer);
    return answer;
  } finally {
    // There are few commands, so none is left out.
    const values = trace.leftOut > 0 ? { "fw.left_out": trace.leftOut } : {};
    const parts = trace.end({ failed, values });
    sender.trace({ number: randomBytes(16).toString("hex"), links: [], parts, matters: true });
    await sender.close(longestToSendMs);
  }
}
