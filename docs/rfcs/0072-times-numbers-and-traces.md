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
    "rest": 31,
    "busy": 24
  }
}
```

For the tool: `npm install @riokulabs/frame-telemetry`, and `OTEL_EXPORTER_OTLP_ENDPOINT=http://collector:4318`.

In NestJS, one installs the SDK of OpenTelemetry with its instrumentations, writes a file that has to load before the app, and writes a span by hand for each part that no instrumentation knows. Without a tool, there is nothing.

## Rules

### What is measured

1. `measure(name, run)` stands beside `log`, wherever that is (RFC 30 rule 53). It calls `run` once and gives what `run` gives, or throws what it throws. For a promise, it gives a promise of the same value.
2. The name has to be written out in the code, by RFC 30 rules 54 and 66, and has 60 characters at most. While the app runs, one that is not there or is longer becomes `other`.
3. `measure` never throws by itself, and changes nothing about transactions, limits and rights.
4. The time of a request begins when its head has arrived and it is its turn (RFC 64 rule 24). It ends at the beginning of its answer, or when whoever asked is gone. The time in which the server waits for the sender does not count: from asking for the body until all of it is there. So a slow sender, a slow reader and an open stream make no request slow, and a slow check before a large body does.
5. Each moment of it counts once, for the first of these that is going on: a statement in the database, waiting for a connection, `measure`, the rest. So the four together are the whole time, also if things run beside each other. `busy` stands beside them: for how much of the time the process was computing, for this request or for another one (`eventLoopUtilization` of Node.js). If it is nearly the whole time, the database was not slow. The process was only not free to hear its answer.
6. Times come from `performance.now()`, so a clock that is set changes nothing.

### The line for a slow request

7. A request of `core.slowMs` milliseconds or more gives the entry `request.slow`, with the values of the example, in whole milliseconds. `questions` is the number of calls of `data`. `longest` is the name of the `measure` that has the largest part of `measured`, and is missing if that is 0.
8. `core.slowMs` is a whole number from 1 to 60,000. By default it is 1,000.
9. `route` is the pattern, never the path. A request that no route took has `none`.
10. At most 10 such entries are written in a second. If there were more, the entry `request.slow_more` says at the end of that second how many, as `count`. Otherwise a rush would fill the log when it is needed most.
11. A slow request that also fails has both entries, with the same number.
12. Jobs and commands give no such entry: they are often long.

### Who sends

13. The core only measures, and hands over what it has as plain data. It knows no package of OpenTelemetry. Only `@riokulabs/frame-telemetry` does, also for rule 20.
14. `@riokulabs/frame-telemetry` sends it, as OTLP over HTTP. It is no plugin, and the app writes no code for it.
15. The core loads it if `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` or `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` is set, or if the `package.json` of the app names it. Nothing is sent to an address that nobody set.
16. If one of these is set and the package is not there, the app does not start: `telemetry.missing`, with the command that installs it, and with rule 37 as the other way out. So it is if the package is there and cannot be loaded, such as after an installation that was cut off. A command only warns, and runs.
17. If its version is not that of `@riokulabs/frame`, the app does not start: `telemetry.wrong_version`.
18. The first address turns on numbers and traces, each of the others only its own.
19. Without the package, the core collects only what rule 7 needs.
20. If the app has set up OpenTelemetry itself before it starts, everything goes to what it set up, and nothing is sent by us. It gets the same data as our own would, and nothing more. Its own setup then decides which traces are kept and which number they have, so rules 24 and 29 to 33 do not hold. The number of the request is in the first part, as `fw.request`. A job has no link to its request there, because that request has another number. Traces and numbers count by themselves: what the app has not set up goes to the address, if there is one. What other packages report in the code of a request stands in traces of its own, because the request is handed over only after its end. If it watches `node:http` as well, each request is there twice, and what those packages report stands below theirs. The guide says how to turn that off, and what is lost by it.

### Numbers

21. RFC 30 rules 25 to 31 hold, with the package in place of the core. Its table gets:

    | Name                  | Kind      | Labels                                       |
    | --------------------- | --------- | -------------------------------------------- |
    | `fw.db.pool.waiting`  | Gauge     | None                                         |
    | `fw.http.refused`     | Counter   | `code`: that of a refusal by a limit or rush |
    | `fw.eventloop.delay`  | Histogram | None                                         |
    | `fw.measure.duration` | Histogram | `name`, `result`: `ok` or `failed`           |

22. The label `name` has at most 1,000 values, and each further one is `other`. Names come from the code (rule 2), so an app does not get there.

### Traces

23. A request, a job and a command that uses the database make one trace each. Only `state` makes none, because a tool may call it every few seconds. These are its parts:

    | Part        | Its name              | It has                                                                                         |
    | ----------- | --------------------- | ---------------------------------------------------------------------------------------------- |
    | Request     | `POST /invoices`      | `http.request.method`, `http.route`, `http.response.status_code`                               |
    | Action      | `invoice.send`        | `fw.plugin`, `fw.result`                                                                       |
    | Transaction | `transaction`         | `fw.try`                                                                                       |
    | Statement   | `read invoice`        | `db.system.name`, `db.collection.name`, `db.operation.name`: `read`, `count`, `sum` or `write` |
    | Waiting     | `wait for connection` | Nothing                                                                                        |
    | Job         | `letter.send`         | `fw.try`                                                                                       |
    | Command     | `migrate expand`      | Nothing. Only those that use the database have a trace                                         |
    | `measure`   | `mail company`        | Nothing                                                                                        |

    One that failed by our fault (RFC 30 rule 8) also has `error.type`: a code, or `error` for `measure` and for an error that has no code of ours. An action that was refused has `fw.result` alone. A command that ends with a problem has the code of the first one. The questions of a request that only reads share one transaction, so they stand below that, and beside a `measure` that asks them. A statement that the framework needs for itself, such as for rights, the history or the end of a transaction, has `framework` in place of the collection.
24. The number of the trace is that of the request, and for a job its own (RFC 30 rules 1 and 2). So the number in an answer finds the trace. Each try of a job is sent by itself, with the number that stands as `run` in the log. That is another one for each try, so two of them never look like one.
25. The first part of a trace also has the number of the request as `fw.request`, and the ID of the workspace. For a job, `fw.request` is that of the request that promised it, as in the log, and `fw.run` its own. The first part of each trace has the last 16 digits of its number as its own number, so a job can point to it without having kept more.
26. No part has the ID of a person, a value, a path, a query, a header, the address of the sender, the text of a statement or the text of an error.
27. The trace of a job has a link to the request that promised it. One at a fixed time has none, because no request did.
28. `traceparent` of a request becomes a link if its form is right, and is otherwise ignored. It is never the parent, also not from a proxy, because most proxies pass on what a stranger sent. `tracestate` and `baggage` are ignored.
29. A trace is chosen if it failed by our fault (RFC 30 rule 8) or was slow by rule 7. Of all others, 1 of 10 is chosen, or the share in `OTEL_TRACES_SAMPLER_ARG`, from 0 to 1. A request that a limit or a rush has refused is one of the others, however long it waited before: `limit.exceeded` and `system.busy`. So is one that could not reach the database, `workspace.unavailable`. In both cases, thousands get the same answer at once, and would take the place of a mistake in the code. A job is never slow (rule 12). A command is always chosen, because there are few. A share that is no such number ends the start with `settings.invalid_value`.
30. Which of the others are chosen is worked out from the number of the request, for a job from that of the request that promised it. So both are chosen, or neither.
31. A trace ends with the time of rule 4, or with its job or command. Rule 29 is decided then. A part that still runs ends there, and later ones are not in it.
32. A trace has its first 200 parts. How many more there were stands in the first part, as `fw.left_out`.
33. Traces are sent every 5 seconds, about 1,000 parts at once, and one sending after the other. What comes while they are sent waits for the next 5 seconds. At most 10,000 parts wait for that, those on their way included, and at most 5,000 of them for traces that were neither slow nor failed. What comes then is dropped, and counts.
34. No request waits for sending, and none notices if it fails. The entries are `traces.not_sent`, once, if a sending failed or there was no room for a trace, and `traces.sent_again` with the number of dropped traces after the first 5 seconds in which none was lost. A sending that failed is not repeated later. The others wait on.
35. At the end of the process, what waits has 1 second, together with the log (RFC 30 rule 22).

### What the operator sets

37. `core.telemetry` is `true` or `false`, and `true` by default. With `false`, the package is not loaded, and none of the addresses counts. That is for a platform that sets the address in every container.
38. These are secrets of the app, for RFC 11 rule 44 and for `shown`, as they stand and decoded:
    - Each value in `OTEL_EXPORTER_OTLP_HEADERS`, `OTEL_EXPORTER_OTLP_METRICS_HEADERS` and `OTEL_EXPORTER_OTLP_TRACES_HEADERS` by itself, and also what follows a word such as `Basic` in it.
    - Of the three addresses: what stands before the host, each value in the query and the query as a whole, and the path and each part of it, if it is not only `/v1/traces` or `/v1/metrics`. Some tools have their key in the path.

    A text of fewer than 8 characters counts only if the name of its header, or its name in the query, has `auth`, `key`, `token`, `secret`, `pass` or `cookie` in it, in whatever letters. `x-tenant=1` would otherwise hide every text with a 1 in it. A password before the host always counts, and a user name always if no password stands beside it.
39. A problem or an entry names the variable, and of an address the host at most.
40. The start warns with `telemetry.not_encrypted` if an address begins with `http:` and leads to another computer.
41. It warns with `telemetry.ignored` for each of these that is set and has no effect: `OTEL_TRACES_SAMPLER`, and `OTEL_EXPORTER_OTLP_PROTOCOL` with a value other than `http/protobuf`.

### What it may cost

36. Without the package, at most 1 of 100 parts of the time of a request. With numbers and traces, at most 10 of 100. The test for speed measures both, on an open route and on a list. If a number is above that, the slice is not done.

## Tables and types

No tables.

```ts
export type Measure = <T>(name: string, run: () => T) => T; // the name as in `log`
// AppSettings.core gets: readonly slowMs: number; readonly telemetry: boolean;

// What the core hands over, at `@riokulabs/frame/telemetry`. Only for our own package, as `/app` is only for programs.
export interface Telemetry {
  readonly wants: { readonly numbers: boolean; readonly traces: "none" | "chosen" | "all" }; // all: rule 20
  number(name: string, value: number, labels?: Readonly<Record<string, string>>): void;
  trace(ended: EndedTrace): void;
  close(ms: number): Promise<void>;
}
export interface EndedTrace {
  readonly number: string;
  readonly links: readonly { readonly trace: string; readonly part?: string }[];
  readonly leftOut: number;
  readonly parts: readonly Part[]; // the first is the whole
  readonly matters: boolean; // it failed or was slow, for rule 33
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

| Code                      | When      | What to do                                                                             |
| ------------------------- | --------- | -------------------------------------------------------------------------------------- |
| `telemetry.missing`       | Rule 16   | Install the package, or set `core.telemetry` to `false` (`APP__CORE__TELEMETRY=false`) |
| `telemetry.wrong_version` | Rule 17   | Install the version that the message names                                             |
| `settings.invalid_value`  | 8, 29, 37 | Give a number in the range that is named                                               |

## Security and tenancy

- **What leaves the server** goes to the address that the operator set, and holds names from the code, times, codes and the ID of a workspace. Who asked is found in the log, by the number.
- **Nobody outside chooses a number of ours** or joins theirs to ours (rule 28). A rush of strangers makes us keep no more than 1 of 10 of what was refused (rule 29), and cannot take the place of slow and failed ones (rule 33).
- **The key for the tool** stands in a list or in the address, so looking for the whole value would not find it. Rule 38 takes it apart.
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

| Slice | What                                                  | After |
| ----- | ----------------------------------------------------- | ----- |
| 1     | Rules 1 to 12, `measure` and `request.slow`           |       |
| 2     | Rules 13 to 22 and 37 to 41, the package with numbers | 1     |
| 3     | Rules 23 to 35, traces                                | 2     |

Rule 36 is measured in each. Slice 2 begins with the cost of the packages, before anything rests on them.

## How to test it

| Rules    | Test                                                                                                                                                                                                                                                                                                                       |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 6   | `measure` with a value, a promise and an error. One inside another, and two beside a statement: the four times add up to the whole                                                                                                                                                                                         |
| 7 to 12  | 999 and 1,000 ms with a clock of the test. A stream, a slow reader, a slow sender. A slow check before a body of 200 KB: it is slow, and the time of the body is not in it. A process that computes for 900 ms while a statement takes 5. 1,000 slow requests in a second: 10 lines, and one with the number of the others |
| 13 to 20 | An address without the package, and with another version. The package without an address: nothing is sent, also not to this computer. An app with an OpenTelemetry of its own                                                                                                                                              |
| 21, 22   | A collector in the test. 1,001 names                                                                                                                                                                                                                                                                                       |
| 23 to 35 | A request that promises a job. 201 parts. A wrong `traceparent`, and one from a proxy. A collector that is away. 5,000 refused requests in a second beside a slow one: the slow one is there. (S) What was typed is searched for in everything that the collector got                                                      |
| 37 to 41 | (S) A key in each list, with codes and behind `Basic`, and one in the address: each by itself in the text of an error and in `shown`. `false` with an address                                                                                                                                                              |
| 36       | The test for speed, with and without                                                                                                                                                                                                                                                                                       |

**Tried:** `busy`, in a small program with Node.js 26: 900 of 900 ms while other code computed, 0 of 301 while it only waited, and 0.1 µs for each look. **Not tried:** the rest. That the exporter takes plain objects is read from the tests of OpenTelemetry, and slice 2 tries it first.
