# Limits and fairness

Every limit is an entry in one catalog, with an ID, a default, a scope and one error. A limit that is not in the catalog is a bug.

## How a limit is defined

Core and plugins register limits in the same way (SHR-02). The limits service in Tenancy counts and enforces them (TEN-14). Each entry has:

- **ID and unit**, such as `query.pageSize` in records
- **Default and ceiling.** An operator can raise a value up to the ceiling. A workspace can only lower it, or receive a plan value from the operator.
- **Scope**: request, record, principal, workspace, process or deployment
- **Moment**: build, admission or run
- **Result**: reject, delay or stop

Documentation, OpenAPI schemas, the MCP tool descriptions and the admin usage page are generated from the catalog.

## Catalog

These numbers are starting points to test, not measurements.

| Limit                                                  | Default                    | Ceiling        | Moment and result                      |
| ------------------------------------------------------ | -------------------------- | -------------- | -------------------------------------- |
| Request body, not files                                | 1 MB                       | 16 MB          | Admission, reject                      |
| Page size (MCP: 20, at most 100)                       | 25                         | 200            | Admission, reject                      |
| Relation depth per query                               | 3                          | 6              | Admission, reject                      |
| Estimated records per query, with relations            | 10,000                     | 50,000         | Admission, reject                      |
| Condition nodes and nesting                            | 100 and 8                  | 500 and 16     | Build or admission, reject             |
| Relations crossed by a condition                       | 2                          | 3              | Build, reject                          |
| Database statement time, web                           | 5 s                        | 30 s           | Run, stop                              |
| Database statement time, worker                        | 60 s                       | 15 min         | Run, stop                              |
| Request time                                           | 30 s                       | 120 s          | Run, stop                              |
| Stored JSON per record                                 | 1 MB                       | 8 MB           | Admission, reject                      |
| Blocks per record                                      | 500                        | 5,000          | Admission, reject                      |
| Upload size                                            | 100 MB                     | Storage driver | Admission, reject                      |
| Runtime fields per collection                          | 100                        | 500            | Admission, reject                      |
| Changed records in one transaction                     | 500                        | 2,000          | Admission; larger work becomes a batch |
| Records in one batch                                   | 50,000                     | 1,000,000      | Admission, reject                      |
| Nested action calls                                    | 8                          | 16             | Run, reject                            |
| Automation hops per cause                              | 5                          | 10             | Run, stop and report                   |
| Changes by one rule to one record                      | 10 per hour                | 100            | Run, stop and report                   |
| Workflow steps defined / run                           | 200 / 10,000               | 500 / 50,000   | Build / run, stop                      |
| Recipients per notification                            | 1,000                      | 10,000         | Admission; more needs a batch          |
| Actions per cause                                      | 100                        | 1,000          | Run, stop and report                   |
| Job share per workspace, only while others wait        | 25% of workers, at least 1 | 100%           | Run, delay                             |
| Hard job cap per workspace                             | Off                        | Any            | Run, delay                             |
| Job lanes per workspace                                | 8                          | 32             | Run, delay                             |
| Waiting jobs per workspace                             | 100,000                    | 1,000,000      | Admission, reject new bulk work        |
| Requests per principal                                 | 600 per minute             | None           | Admission, reject                      |
| Requests at once per workspace, only while others wait | 50% of a process           | 100%           | Admission, reject                      |
| Live streams per session / workspace                   | 5 / 1,000                  | 20 / 10,000    | Admission, reject                      |
| Agent grant, calls / writes                            | 600 / 100 per hour         | Set by owner   | Admission, pause the grant             |
| Agent grant, records read                              | 10,000 per day             | Set by owner   | Admission, pause the grant             |
| Failed sign-ins per account                            | 10 per 15 min              | 20             | Admission, delay                       |
| AI spend per workspace                                 | 0 until set                | None           | Admission, reject                      |
| Webhook response time                                  | 15 s                       | 30 s           | Run, retry later                       |

## Query cost

Cost is the estimated number of records returned, including relations (DAT-20). It is worked out before any SQL runs: the page size, multiplied by the limit of each included relation. The response reports it, so a client can learn before it is rejected. An unindexed filter on a large collection is refused, whatever its cost. The estimate can miss a slow plan, so statement time is a second limit.

Dashboards, polling and live updates use the same budget as other requests. Each dashboard widget is one query, and a slow widget fails alone.

## Fairness

A request rate alone does not stop one tenant from holding every database connection. The important limits are therefore on work in progress (SHR-03).

1. Each process gives a workspace at most half of its request slots while others are waiting. A quiet system lets one workspace use all of them.
2. Workers choose the lane that has waited longest within each job class (BEH-11). The job share applies only while another workspace waits. The hard cap, if set, always applies.
3. Interactive work has reserved worker slots, so a large import cannot delay notifications.
4. An isolated workspace has its own connection pool. It still shares processes.

With one workspace, these rules have no effect, unless a hard cap is set.

## Exact and approximate counters

SQL is the only required service (OPS-02), so counters differ by purpose (SHR-04).

| Counter                                 | Where                            | Accuracy                                                                 |
| --------------------------------------- | -------------------------------- | ------------------------------------------------------------------------ |
| Request rate                            | Process memory                   | Per process; the total can reach the limit times the number of processes |
| Request rate with Valkey                | Shared driver                    | Close to exact                                                           |
| Failed sign-ins, tokens, one-time codes | SQL                              | Exact                                                                    |
| Running jobs                            | SQL claim                        | Exact at the time of the claim                                           |
| Storage, records, AI spend              | SQL usage rows, added in batches | About one minute behind                                                  |

A single SQL row per request would be a hot row, which Galera handles badly. The documentation must state the multiplied limit. Paid quotas need the usage rows, which are reconciled each day.

## What the caller sees

- Rate and concurrency limits return 429 with `Retry-After`. Too much total load returns 503.
- Size and cost limits return a 4xx error that is not retryable.
- Every limit error includes the limit ID, the allowed value, the actual value and the fix.
- Agents get the same fields, so they can make a smaller request.

The admin shows current use and the last rejections, and warns at 80 percent. Metrics count rejections per limit. The workspace ID goes in logs only, since as a metric label it would create too many series (OPS-06).

## Depends on

- SHR-01: requires limits per workspace.
- TEN-01: defines who shares.
- OPS-02: only SQL is required, so rate counters are approximate by default.
- CON-02: supplies the error format.
- BEH-03: enforces job shares when a job is claimed.
- DAT-20: gives the query cost.
- TEN-14: the service that counts.

## Affects

- Data, Behavior and AI: register their limits in the catalog. BEH-11 carries out the job share.
- Connectivity: 429, 503 and cost headers.
- Experience: a usage page.
- Plugins: register limits the same way.
