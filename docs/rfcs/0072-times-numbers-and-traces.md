# RFC 72: Where the time went

Status: accepted

Stories: S-057.1, S-057.3, S-057.4

Decisions used: CON-02, FND-03 (Agreed); OPS-06, EVO-03 (Recommended)

Decisions added or changed: OPS-05 ([ADR 15](../decisions/adr/0015-sending-is-a-package-of-its-own.md))

## Summary

Every app says by itself which request was slow and where its time went. Whoever has a tool for numbers and traces installs one more package and sets one address.

## Example

```ts
export const mailing = service("mailing", ({ measure }) => ({
  async send(letter: Letter) {
    return measure("mail company", () => fetch(url, { method: "POST", body: JSON.stringify(letter) }));
  },
}));
```

A request that takes long gives one line, without any setting:

```json
{
  "level": "warn",
  "event": "request.slow",
  "request": "0af76519...",
  "values": {
    "ms": 1840,
    "route": "POST /invoices/:invoice/send",
    "waited": 12,
    "database": 95,
    "questions": 7,
    "measured": 1702,
    "longest": "mail company",
    "rest": 31
  }
}
```

For the tool: `npm install @riokulabs/frame-telemetry`, and `OTEL_EXPORTER_OTLP_ENDPOINT=http://collector:4318`.

In NestJS, one installs the SDK of OpenTelemetry with its instrumentations, writes a file that has to load before the app, and writes a span by hand for each part that no instrumentation knows. Without a tool, there is nothing.

## Rules

### What is measured

1. `measure(name, run)` stands beside `log`, wherever that is (RFC 30 rule 53). It calls `run` once and gives what `run` gives, or throws what it throws.
2. The name has to be written out in the code, by RFC 30 rules 54 and 66. One that is not there while the app runs becomes `other`. It has 60 characters at most.
3. `measure` never throws by itself, and changes nothing about transactions, limits and rights.
4. The time of a request goes from its arrival to the beginning of its answer, or until whoever asked is gone. So a slow reader and an open stream make no request slow.
5. Each moment of it counts once, for the first of these that is going on: a statement in the database, waiting for a connection, `measure`, the rest. So the four together are the whole time, also if things run beside each other.
6. Times come from `performance.now()`, so a clock that is set changes nothing.

### The line for a slow request

7. A request of `core.slowMs` milliseconds or more gives the entry `request.slow`, with the values of the example, in whole milliseconds. `longest` is the name of the `measure` that took longest, and is missing if there was none.
8. `core.slowMs` is a whole number from 1 to 60,000. By default it is 1,000.
9. `route` is the pattern, never the path. A request that no route took has `none`.
10. At most 10 such entries are written in a second. The next one has `leftOut`, with how many were not. Otherwise a rush would fill the log when it is needed most.
11. A slow request that also fails has both entries, with the same number.
12. Jobs and commands give no such entry: they are often long.

### Who sends

13. The core only measures, and hands over what it has as plain data. It knows no package of OpenTelemetry.
14. `@riokulabs/frame-telemetry` sends it, as OTLP over HTTP. It is no plugin, and the app writes no code for it.
15. The core loads it if `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` or `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` is set, or if the `package.json` of the app names it.
16. If one of these is set and the package is not there, the app does not start: `telemetry.missing`, with the command that installs it.
17. If its version is not that of `@riokulabs/frame`, the app does not start: `telemetry.wrong_version`.
18. The first address turns on numbers and traces, each of the others only its own.
19. Without the package, the core collects only what rule 7 needs.
20. If the app has set up OpenTelemetry itself before it starts, everything goes to what it set up, and nothing is sent by us. It gets the same data as our own would, and nothing more. The trace then has the number that OpenTelemetry gives it.

### Numbers

21. RFC 30 rules 25 to 31 hold, with the package in place of the core. Its table gets:

    | Name                  | Kind      | Labels                                       |
    | --------------------- | --------- | -------------------------------------------- |
    | `fw.db.pool.waiting`  | Gauge     | None                                         |
    | `fw.http.refused`     | Counter   | `code`: that of a refusal by a limit or rush |
    | `fw.eventloop.delay`  | Histogram | None                                         |
    | `fw.measure.duration` | Histogram | `name`, `result`: `ok` or `failed`           |

22. Of the names in `measure`, the first 100 are labels, and all others are `other`.

### Traces

23. A request, a job and a command make one trace each. These are its parts:

    | Part        | It has                                                              |
    | ----------- | ------------------------------------------------------------------- |
    | Request     | The method, the pattern of the route, the status, the code          |
    | Action      | Its name, the plugin, `result`                                      |
    | Transaction | Which try it is                                                     |
    | Statement   | The collection, and what it does: `read`, `count`, `sum` or `write` |
    | Waiting     | Nothing                                                             |
    | Job         | Its name, which try it is                                           |
    | `measure`   | Its name, whether it failed                                         |

24. The number of the trace is that of the request, and for a job its own (RFC 30 rules 1 and 2). So the number in an answer finds the trace.
25. The first part of a trace also has the number as `fw.request`, and the ID of the workspace.
26. No part has the ID of a person, a value, a path, a query, a header, the address of the sender, the text of a statement or the text of an error.
27. The trace of a job has a link to the request that promised it.
28. `traceparent` of a request becomes a link if its form is right, and is otherwise ignored. It is never the parent, also not from a proxy, because most proxies pass on what a stranger sent. `tracestate` and `baggage` are ignored.
29. A trace is kept if it failed by our fault (RFC 30 rule 8) or was slow by rule 7. Of all others, 1 of 10 is kept, or the share in `OTEL_TRACES_SAMPLER_ARG`, from 0 to 1. Something else there ends the start with `settings.invalid_value`.
30. Which of the others are kept is worked out from the number of the request, for a job from that of the request that promised it. So both are kept, or neither.
31. This is decided when it has ended.
32. A trace has its first 200 parts. How many more there were stands in the first part, as `fw.left_out`.
33. Traces are sent every 5 seconds. At most 10,000 parts wait for that. What comes then is dropped, and counts.
34. No request waits for sending, and none notices if it fails. The entries are `traces.not_sent`, once, and `traces.sent_again` with the number of dropped traces.
35. At the end of the process, what waits has 1 second, together with the log (RFC 30 rule 22).

### What it may cost

36. Without the package, at most 1 of 100 parts of the time of a request. With numbers and traces, at most 10 of 100. The test for speed measures both, on an open route and on a list. If a number is above that, the slice is not done.

## Tables and types

No tables.

```ts
export type Measure = <T>(name: string, run: () => T) => T; // the name as in `log`
// AppSettings.core gets: readonly slowMs: number;

// What the core hands over, at `@riokulabs/frame/telemetry`. Only for our own package, as `/app` is only for programs.
export interface Telemetry {
  readonly wants: { readonly numbers: boolean; readonly traces: boolean };
  number(name: string, value: number, labels?: Readonly<Record<string, string>>): void;
  trace(ended: EndedTrace): void;
  close(ms: number): Promise<void>;
}
export interface EndedTrace {
  readonly number: string;
  readonly links: readonly { readonly trace: string; readonly part?: string }[];
  readonly leftOut: number;
  readonly parts: readonly Part[]; // the first is the whole
}
export interface Part {
  readonly kind: "request" | "action" | "transaction" | "statement" | "waiting" | "job" | "command" | "measure";
  readonly name: string;
  readonly parent?: number; // its place in `parts`
  readonly startedAt: number; // milliseconds since 1970, with a fraction
  readonly ms: number;
  readonly failed?: string; // a code
  readonly values?: Readonly<Record<string, string | number | boolean>>;
}
```

`measure` waits for a promise and gives it back. The package makes the form of OpenTelemetry from an `EndedTrace`. Its exporter takes plain objects of that form, so no tracer runs beside the app.

## Errors

| Code                      | When    | What to do                                    |
| ------------------------- | ------- | --------------------------------------------- |
| `telemetry.missing`       | Rule 16 | Install the package, or take the address away |
| `telemetry.wrong_version` | Rule 17 | Install the version that the message names    |
| `settings.invalid_value`  | 8, 29   | Give a number in the range that is named      |

## Security and tenancy

- **What leaves the server** goes to the address that the operator set, and holds names from the code, times, codes and the ID of a workspace. Who asked is found in the log, by the number.
- **Nobody outside chooses a number of ours,** makes us keep a trace, or joins theirs to ours (rules 28 and 30).
- **`OTEL_EXPORTER_OTLP_HEADERS`** can hold a key. It is treated as a secret of the app: it is never in the log, the state or a problem.
- **Numbers name no workspace** (OPS-06), so 10,000 workspaces make no more of them than one.

## What we did not choose, and why

| Alternative                                              | Why not                                                                                               |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| The packages of OpenTelemetry in the core                | Everybody would install 13 MB, and most send nothing                                                  |
| The tracer of OpenTelemetry, with a span for each part   | It decides at the beginning whether to keep a trace, when nobody knows yet that it will be slow       |
| Keeping slow ones with a collector                       | It works, and needs another program that somebody has to run                                          |
| `traceparent` as the parent, if a trusted proxy sends it | A stranger could then choose the number of our traces, because the proxy passes theirs on             |
| Sending `traceparent` along with `fetch` in `measure`    | It would tell a foreign company a number of ours. It can come when somebody has two apps of their own |
| The address of a request in its trace                    | It can hold what a customer typed                                                                     |

## Order of building

| Slice | What                                        | After |
| ----- | ------------------------------------------- | ----- |
| 1     | Rules 1 to 12, `measure` and `request.slow` |       |
| 2     | Rules 13 to 22, the package with numbers    | 1     |
| 3     | Rules 23 to 35, traces                      | 2     |

Rule 36 is measured in each. Slice 2 begins with the cost of the packages, before anything rests on them.

## How to test it

| Rules    | Test                                                                                                                                                                                     |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 6   | `measure` with a value, a promise and an error. One inside another, and two beside a statement: the four times add up to the whole                                                       |
| 7 to 12  | 999 and 1,000 ms with a clock of the test. A stream, a slow reader. 1,000 slow requests in a second: 10 lines, and the next one has the number of the others                             |
| 13 to 20 | An address without the package, and with another version. The package without an address. An app with an OpenTelemetry of its own                                                        |
| 21, 22   | A collector in the test. 101 names                                                                                                                                                       |
| 23 to 35 | A request that promises a job. 201 parts. A wrong `traceparent`, and one from a proxy. A collector that is away. (S) What was typed is searched for in everything that the collector got |
| 36       | The test for speed, with and without                                                                                                                                                     |

**Tried:** nothing yet. That the exporter takes plain objects is read from the tests of OpenTelemetry, and slice 2 tries it first.
