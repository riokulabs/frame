// Which traces an app hands over to be sent.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { EndedTrace } from "@unpublished/contracts";
import { labelsOfRequest } from "../../src/run/request-numbers.ts";
import { AppTraces } from "../../src/run/traces.ts";

test("S-057.3 in a rush of refused requests, the slow one and the failed one keep their trace, and one of ten of the others", () => {
  const sent: EndedTrace[] = [];
  const app = {
    plugins: [],
    core: { get: () => 1_000 },
    telemetry: { traces: { share: 0.1 } },
  };
  const prepared = { actions: { catalog: [] }, app, jobs: new Map() } as unknown as ConstructorParameters<
    typeof AppTraces
  >[1];
  const traces = new AppTraces((ended) => sent.push(ended), prepared);
  const numberOf = (place: number) =>
    Math.ceil((place / 5_000) * 2 ** 32)
      .toString(16)
      .padStart(32, "0");
  const ask = (number: string, status: number, tookMs: number, failure?: string) => {
    const ended = {
      method: "GET",
      status,
      kind: "route",
      name: "GET /tickets",
      isBrokenOff: false,
      isStranger: false,
    } as const;
    traces.request({ number, failure, traceLink: undefined }).end(labelsOfRequest(ended, "https"), tookMs, undefined);
  };
  for (let place = 0; place < 5_000; place += 1) {
    const isBusy = place % 2 === 0;
    ask(numberOf(place), isBusy ? 503 : 429, 1, isBusy ? "system.busy" : "limit.exceeded");
  }
  const [slow, failed, quick] = ["d", "e", "f"].map((letter) => letter.repeat(32)) as [string, string, string];
  ask(slow, 200, 1_000);
  ask(failed, 500, 1, "action.failed");
  ask(quick, 200, 999);
  assert.deepEqual(
    sent.filter(({ matters }) => matters).map(({ number }) => number),
    [slow, failed],
  );
  assert.equal(sent.length, 502);
});
