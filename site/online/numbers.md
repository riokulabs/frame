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

`http.server.request.duration` is a histogram in seconds: from the head of a request to the beginning of its answer. So it also counts the requests, and those that failed. It has these labels:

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

## Not there yet

Numbers about jobs, actions and the database, and traces. Until then, the [log](./logs.md) says where the time of a slow request went.

## Related

- [Logs](./logs.md)
- [Is it running?](./health.md)
