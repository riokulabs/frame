# The parts of one request

[Numbers](./numbers.md) say that a route is slow. A trace says why, for one request: its action, each question to the database, and what your code measures, each with its time.

They go to the same tool, with the [same package and address](./numbers.md). A tool that shows traces is [Jaeger](https://www.jaegertracing.io), for example. If traces should go somewhere else than numbers, each has an address of its own, which is used as it is:

```sh
OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=http://jaeger:4318/v1/traces
OTEL_EXPORTER_OTLP_METRICS_ENDPOINT=http://collector:4318/v1/metrics
```

There is no code to write. The app sends every 5 seconds, and what is left when it stops.

## What you see

A request that adds a ticket and starts a job:

```text
POST /tickets                 18.8 ms
  wait for connection          0.1 ms
  transaction                  5.8 ms
    read framework             0.8 ms
  ticket.open                 12.5 ms
    wait for connection        0.1 ms
    transaction               10.5 ms
      write ticket             0.4 ms
      write framework          0.6 ms
```

| Part                  | What it is                                                                        |
| --------------------- | --------------------------------------------------------------------------------- |
| `POST /tickets`       | The request, named as in your code                                                |
| `ticket.open`         | An [action](../core/actions.md), with `fw.result`: `ok`, `refused` or `failed`    |
| `wait for connection` | All connections to the database were in use                                       |
| `transaction`         | With `fw.try`: 2 or more if another transaction was in its way                    |
| `read ticket`         | A question to the database: `read`, `count`, `sum` or `write`, and the collection |
| `read framework`      | One that the framework needs for itself, such as for rights or the history        |
| `invoice.remind`      | A [job](../core/jobs.md), with `fw.try`                                           |
| `mail company`        | What your code [measures](./logs.md#measure-a-part-yourself)                      |

All questions that a request only reads with share one transaction. So they stand below that, and beside a `measure` that asks them.

A part is marked as failed only if the app is to blame. A wrong input, a missing right or a name that is taken is none, so whoever looks for failed traces does not find them.

## From an answer to its trace

The number in the answer, `request`, is the number of the trace. It also stands in each line of the [log](./logs.md). Look for it in your tool.

A job has a trace of its own for each try, with a link to the request that started it. Its number is `run` in the log. A job at a fixed time has no such link, and after `jobs retry` it leads nowhere: no request has started it then.

## What is not in it

No path that somebody typed, no value, no header, no text of a question or an error, and no person. Of the company, there is the ID.

If a request comes with a `traceparent`, its trace has a link to that one. It never takes the number, because anybody can send that header.

## Which ones are kept

Each request that failed, each that was [slow](./logs.md#slow-requests), and each job that failed. Of all others, one of ten. Another share, such as one of a hundred:

```sh
OTEL_TRACES_SAMPLER_ARG=0.01
```

It goes from 0 to 1, for none and for all. A request is chosen by its number, and a job by that of the request that started it. So of the usual ones, both are there or neither.

A request that a limit or a rush has refused, with 429 or 503, counts as neither failed nor slow here. The same goes for one that could not reach the database. There can be thousands of them, and the [log](./logs.md) and the [numbers](./numbers.md) show them too.

## If the tool is away

No request waits, and none notices. 10,000 parts wait in the memory for the next sending, and half of that is kept free for failed and slow requests. What comes then is dropped. The [log](../reference/log-events.md) says `traces.not_sent` once, and `traces.sent_again` with the number of the missing ones when all arrive again.

## If you have set up OpenTelemetry yourself

Perhaps you load a file with `node --import ./otel.js`, to see what other packages do. Then everything of this page and of [Numbers](./numbers.md) goes there too, and the app sends nothing by itself. So you have all of it in one tool. An address is not needed. The [package](./numbers.md) has to stand in the `package.json` of the app.

**What other packages report stands in traces of its own,** and not below the request in which it happened, such as a call to another program. The app hands over a request only when it has ended.

The packages of OpenTelemetry can watch `node:http` as well. Then each request is there twice: once from the app, with its actions and questions to the database, and once from them, with what the other packages report below it. You can choose:

- **Leave it on,** if you want to see a request together with its calls to other programs.
- **Turn it off for the requests that come in,** if each request should be there once. Then those calls have no request above them any more:

```js title="otel.js"
import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";
import { NodeSDK } from "@opentelemetry/sdk-node";

const instrumentations = getNodeAutoInstrumentations({
  "@opentelemetry/instrumentation-http": { disableIncomingRequestInstrumentation: true },
});
new NodeSDK({ instrumentations: [instrumentations] }).start();
```

Your set-up decides then which traces are kept, and gives them numbers of its own. So look for the number of an answer as `fw.request`. A job has the same `fw.request` as the request that started it, in place of a link.

## Commands

A command that uses the database has a trace too, such as `migrate expand`: how long it took, and the code if it ended with a problem. Only `state` has none, because a tool may call it every few seconds. A migration asks the database many things. A trace has the first 200 parts, also that of a request, and `fw.left_out` in the first one says how many more there were. So if that number is there, the slow part can be one that you do not see. Each one is kept. It needs the same address, so set it also where your release runs the command.

## Related

- [Numbers for your monitoring](./numbers.md)
- [Logs](./logs.md)
