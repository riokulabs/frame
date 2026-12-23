# Performance budgets

A pull request is blocked by counts that do not vary, not by raw timing on shared machines. Timing is compared with the previous code on the same machine (SHR-07).

## What is measured

| Tier          | Runs                                                | Measures                                                                       | Blocks a merge                          |
| ------------- | --------------------------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------- |
| Counts        | Every pull request                                  | Queries, rows read, bytes returned, plan shape, memory allocated, package size | Yes                                     |
| Paired timing | Pull requests that touch hot paths, and every merge | New code against old code, alternating on one machine                          | Yes, for a clear loss                   |
| Load          | Nightly, fixed hardware                             | Latency at a set request rate, fairness, memory over time                      | No; opens an issue and blocks a release |
| Large data    | Weekly and before a release                         | 10 million records, 1,000 workspaces, PostgreSQL 16 and MariaDB 11.8           | Blocks a release                        |

Counts find most real problems. A new query per record shows as 101 queries instead of 2 on any machine.

## Budgets

These are targets to test. None has been measured. Existing targets for idle memory (under 256 MB) and projection cost (at most 25% of serialization) stay as written.

| Measure                                                                                | Target                                           |
| -------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Queries for a list with two relations                                                  | 3 or fewer, for any page size                    |
| Extra queries for access rules                                                         | 0 on a cached plan with a current policy version |
| Framework time compared with hand-written Fastify and Kysely code, same SQL and output | At most 1.5 times at the median                  |
| Create one record, including commit record and outbox                                  | One round trip more than the plain write at most |
| Plan cache hit rate in the load test                                                   | 95% or more                                      |
| Start to ready, 100 collections                                                        | Under 3 seconds                                  |
| List of 50 records, p95, reference machine and data                                    | Under 50 ms                                      |
| Outbox to job start, p95, SQL driver                                                   | Under 1 second                                   |
| Quiet workspace p95 while another one floods                                           | At most 2 times its normal value                 |

The ratio to hand-written code is the most honest number. It holds across machines and shows what the framework costs.

## Reliable timing

1. Build the old and new commits on the same runner.
2. Run them in alternating order for at least 20 pairs, after warm-up.
3. Compare each pair and calculate a confidence interval for the ratio.
4. Fail only if the whole interval is above a 10% loss. If it crosses 10%, run 20 more pairs, then report "unclear".
5. An override needs a written reason in the pull request, and the budget file changes with it.

Two checks keep the method honest. An unchanged commit compared with itself must pass. A build with an added 15% delay must fail. Both run weekly.

Load tests use a fixed arrival rate. A test that waits for each reply before sending the next hides slow periods, because it sends less when the system is slow.

## Query plans

Each standard query stores the shape of its plan for each supported version of both engines: the index used, the join order and whether a full scan occurs. The test data and table statistics are fixed first. A new full scan on a large table fails the build. Estimated costs and times are not compared, because they change between database versions.

## Where budgets live

Budgets are in one file in the repository, with an owner for each line. A plugin can have its own file, which the same tool checks. The reference machine, database settings and data generator are versioned with it. A result without those details is not published.

Production exposes the same measures: query count, plan cache hits, cost and time per action. A slow request in production can then be compared with the test that should have caught it.

## Depends on

- AUT-02: compiled access is what makes a zero-query target possible.
- DAT-01: every budget applies to both engines.
- DAT-04: plans and projections come from the compiled model.
- OPS-02: the baseline uses only SQL and file storage.
- SHR-03: the fairness target tests its rules.
- EVO-09: sets the versions to test.

## Affects

- Operations: metric names match the budget file.
- Data and Authorization: standard queries need fixtures.
- Developer experience: application teams can use the same tool.
- Evolution: a release is blocked by a failed load or large data run.
