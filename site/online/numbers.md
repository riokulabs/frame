# Numbers for your monitoring

The app measures how long its requests take, and sends that to the tool where you watch your servers. It speaks OpenTelemetry (OTLP), which most of these tools take, or a collector in front of them.

Install the package that sends, in the version of the framework:

```sh
npm install @unpublished/frame-telemetry
```

Then set one address, and start the app again:

```sh
OTEL_EXPORTER_OTLP_ENDPOINT=http://collector:4318
```

There is no code to write. The app sends once a minute, and what is left when it stops. If the tool does not answer, the app goes on as always.

## What you get

| Number                         | What it is                                                                        | Labels             |
| ------------------------------ | --------------------------------------------------------------------------------- | ------------------ |
| `http.server.request.duration` | From the head of a request to the beginning of its answer                         | See below          |
| `fw.http.refused`              | Requests refused by a [limit](../routes/limits.md) or in a rush                   | `code`             |
| `fw.action.duration`           | How long an [action](../core/actions.md) took                                     | `action`, `result` |
| `fw.job.duration`              | How long one try of a [job](../core/jobs.md) took                                 | `name`, `result`   |
| `fw.job.oldest_age`            | How long the oldest job is due that nobody has begun. 0 is good                   |                    |
| `fw.measure.duration`          | What your code [measures](./logs.md#measure-a-part-yourself), also in jobs        | `name`, `result`   |
| `fw.db.pool.wait`              | How long a call waited for a connection to the database                           |                    |
| `fw.db.pool.waiting`           | How many calls wait for one now                                                   |                    |
| `fw.db.transaction.retries`    | Transactions run again, because another one was in their way                      |                    |
| `fw.eventloop.delay`           | How much later than planned the process came to its next work: code that computes |                    |
| `fw.log.dropped`               | Lines of the [log](./logs.md) that did not arrive                                 |                    |

Each duration is a histogram in seconds, so it also counts. `result` is `ok`, `refused` or `failed`: refused is a mistake of whoever asked, and failed one of the app. Of a job, it is `done`, `again` if another try follows, and `failed` if none does.

`http.server.request.duration` has the labels of the standard:

| Label                       | What it is                                                                     |
| --------------------------- | ------------------------------------------------------------------------------ |
| `http.route`                | The route as your code names it, such as `/tickets/:id`. Missing if none fits  |
| `http.request.method`       | `GET`, `POST` and so on. One that is not in the standard is `_OTHER`           |
| `http.response.status_code` | Such as `200`                                                                  |
| `error.type`                | The code again, from 500 on. So you can count failures without a list of codes |
| `url.scheme`                | `http` or `https`                                                              |

No label has an address that somebody typed, a company, a person or a record.

Of the app itself, only its name and its version go along, from its `package.json`, and an ID that is new at each start. That ID keeps several servers and [processes](./processes.md) apart. To add something, such as the place, use `OTEL_RESOURCE_ATTRIBUTES=deployment.environment.name=production`.

## If the tool wants a key

```sh
OTEL_EXPORTER_OTLP_ENDPOINT=https://otlp.example.com
OTEL_EXPORTER_OTLP_HEADERS=api-key=…
```

The key is a [secret](./settings.md) of the app: it is in no line of the log and in no error. The app warns at the start if the address begins with `http:` and leads to another computer, because then the key goes there without encryption.

These variables are those of OpenTelemetry. `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` and `OTEL_EXPORTER_OTLP_METRICS_HEADERS` count for the numbers alone. The first one is used as it stands, and after the general address the app writes `/v1/metrics`. It sends `http/protobuf`, and no other form.

## Switch it off

Some platforms set the address in every container. With [`APP__CORE__TELEMETRY=false`](../reference/settings.md) nothing is sent, and you do not need the package.

## If the app does not start

| Code                      | What to do                                                                 |
| ------------------------- | -------------------------------------------------------------------------- |
| `telemetry.missing`       | An address is set, and the package is not there. Install it, or switch off |
| `telemetry.wrong_version` | Install the package in the version of the framework                        |
| `settings.invalid_value`  | The address has to be one with `http:` or `https:`                         |

## Two alarms to begin with

Wake somebody up for these two, and look at the rest by day:

- **Work waits:** `fw.job.oldest_age` is above 60 for 5 minutes.
- **Requests fail:** more than 1 of 100 in `http.server.request.duration` have a status from 500 on, for 5 minutes.

For Prometheus, both stand in [`alerts.yaml`](https://github.com/riokulabs/frame/blob/main/docs/operations/alerts.yaml), and each names a page that says what to do.

## If the tool is away

No request notices. The [log](../reference/log-events.md) says `numbers.not_sent` once, and `numbers.sent_again` when it arrives again. The numbers count from the start of the app, so only the moments between are missing.

## Not there yet

Traces, which show the parts of one request. Until then, the [log](./logs.md) says where the time of a slow request went.

## Related

- [Logs](./logs.md)
- [Is it running?](./health.md)
