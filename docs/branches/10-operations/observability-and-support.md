# Observability and support

The core measures, and the package `@riokulabs/frame-telemetry` sends by OpenTelemetry ([RFC 72](../../rfcs/0072-times-numbers-and-traces.md)). It puts the workspace ID in traces and logs, and keeps it out of metrics by default (OPS-05, OPS-06). [S-057](../../specs/S-057-see-how-a-running-app-is-doing.md) decides what an operator can see, and what is never recorded. Telemetry is optional: with no exporter configured, only logs to standard output remain.

## Traces

Traces are planned. Today, the number of the request connects an answer with its entries in the log ([RFC 30](../../rfcs/0030-what-a-running-app-shows.md)).

One request, job or agent call makes one trace. A job links to the trace that created it, so a slow webhook can be followed back to the edit that caused it.

| Span           | Important attributes                                             |
| -------------- | ---------------------------------------------------------------- |
| HTTP request   | Standard HTTP attributes, `http.route`                           |
| Action         | Action name, plugin, principal type, workspace ID, dry run       |
| Access compile | Policy version, cache hit                                        |
| Query          | Engine, operation, collection, row count. Never parameter values |
| Transaction    | Attempt number, retry reason                                     |
| Job run        | Job type, attempt, wait time                                     |
| Plugin hook    | Plugin name, hook name                                           |

All slow requests and all that failed by our fault are kept, and 1 of 10 others. RFC 72 decides which parts there are and what each may hold.

## Metrics

HTTP metrics keep their standard names. [`http.server.request.duration`](https://opentelemetry.io/docs/specs/semconv/http/http-metrics/) is stable, a histogram in seconds, and uses the route template instead of the real path. `http.server.active_requests` is still marked as in development there, so we treat it as optional.

Our own metrics use the neutral prefix `fw`. It does not depend on the product name:

| Metric                    | Type      | Labels           |
| ------------------------- | --------- | ---------------- |
| fw.action.duration        | Histogram | Action, result   |
| fw.db.pool.wait           | Histogram | None             |
| fw.db.transaction.retries | Counter   | None             |
| fw.job.oldest\_age        | Gauge     | None             |
| fw.job.duration           | Histogram | Job type, result |
| fw.job.leases\_lost       | Counter   | Queue            |
| fw.timer.stale            | Counter   | None             |
| fw.db.oldest\_transaction | Gauge     | Placement        |
| fw.db.replica\_delay      | Gauge     | Placement        |
| fw.search.delay           | Gauge     | Placement        |
| fw.outbox.delay           | Histogram | Placement        |
| fw.limit.rejected         | Counter   | Limit name       |
| fw.directory.age          | Gauge     | None             |
| fw.migration.databases    | Gauge     | State            |
| fw.eventloop.delay        | Histogram | Role             |

Every label has a fixed or bounded set of values. Error messages, record IDs and slugs are never labels. A CI test runs the workload and fails if a metric creates more than 1,000 combinations.

## Why the workspace is not a label

OpenTelemetry SDKs cap a metric at [2,000 label combinations by default](https://opentelemetry.io/blog/2026/cardinality-limits-in-opentelemetry/). Past the cap, new combinations merge into one overflow point and lose all their labels. A workspace label multiplied by actions and results would reach that quickly, and it would damage the other labels too.

Per-workspace answers come from two other places:

- **Usage records** in SQL, from the limits service, for totals and billing.
- **Traces and logs**, filtered by workspace ID, for single problems.

No metric ever names a workspace, a person or a record ([S-057.3](../../specs/S-057-see-how-a-running-app-is-doing.md)).

## Logs

Logs are one JSON object per line on standard output. The platform handles files and rotation. Each line has a time, a level, a stable event code and the release, and, when known, the number of the request and the IDs of the workspace and the caller ([RFC 30](../../rfcs/0030-what-a-running-app-shows.md)). It has no free text.

Redaction works by permission, not by search (OPS-07):

- Code logs named fields from a declared list. An undeclared field is dropped in production and is an error in development.
- Record content, request bodies, query values, cookies and authorization headers are never on the list.
- There is no type for text. A secret fits no type, so it is left out, and the text of an error is never written. A field with no class counts as personal (TRU-07).
- A pattern scan for tokens and card numbers is a last check. It is not the main defense.
- IP addresses are shortened by default. The audit log keeps full ones where policy requires it.

Planned: an operator can raise the log level for one workspace for up to 60 minutes. The change is audited, and redaction rules stay the same.

Audit is separate: commit records for changes, and security events for sign-ins, denials and exports (TRU-06). Neither is sampled. Logs can be lost, so nothing may rely on them for proof.

## Alerts that ship with the project

- Oldest waiting job over 60 seconds for 5 minutes.
- A transaction open for over 5 minutes, because it slows job claims and blocks index builds.
- More than 1% of requests failing for 5 minutes.
- Pool wait p95 over 200 ms.
- Any database behind the required schema version for over 1 hour.
- No successful backup check in 26 hours.
- Metric overflow seen at all.

Each alert links to a runbook page with the same event code.

## Doctor and support bundle

`doctor` checks a running installation: configuration, database versions and settings, clock difference, storage access, roles, schema state and plugin versions. Each result has a code and a fix (DEV-01).

`support-bundle` is planned. It writes one local archive (OPS-14). Nothing is sent anywhere.

| Included                                           | Never included                                     |
| -------------------------------------------------- | -------------------------------------------------- |
| Versions, plugin list, capability map              | Record content                                     |
| Configuration with secrets removed                 | Passwords, tokens and keys                         |
| Schema hash and structure                          | User names and email addresses                     |
| Migration journal, doctor results                  | Files                                              |
| Counts, metrics and query plans without values     | Workspace names. IDs are replaced by random labels |
| The last 1,000 warnings and errors after redaction | Request and response bodies                        |

The command shows a list of contents before it writes the archive. Customer names can appear in collection names, so schema structure can be left out.

## Depends on

- FND-02: roles become part of the process identity.
- DAT-04: the compiled schema tells the logger which fields are secret or personal.
- TRU-01, TRU-06, TRU-07: secret fields, separate audit streams and personal field classes.
- SHR-04: usage counts are kept in SQL.
- TEN-14: the limits service supplies per-workspace usage.

## Affects

- Foundation: plugins declare their log fields and metrics, and contract tests check them.
- AI: agent calls use the same trace, and prompts follow the no-content rule.
- Connectivity: edges must supply the route template and pass trace context.
