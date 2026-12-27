# frame-telemetry

Sends the numbers of an app to a collector of OpenTelemetry. Install it beside the framework, in the same version, and set one address:

```sh
OTEL_EXPORTER_OTLP_ENDPOINT=http://collector:4318
```

There is no code to write: the framework loads this package by itself when an address is set.
