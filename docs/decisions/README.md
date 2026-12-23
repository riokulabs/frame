# Decisions and impact

Every decision has an ID, what it depends on and what it affects. Before changing one, look it up here to see what else needs a second look.

The plan holds 264 decisions: 64 agreed, 181 recommended and 19 that need a test.

## Most expensive to change

These sit under most of the plan. Challenge them now, because later is costly.

| ID     | Decision                                                                     | Decisions affected |
| ------ | ---------------------------------------------------------------------------- | ------------------ |
| DAT-03 | Schema is JSON with one source of truth; files in Git are the default        | 198                |
| DAT-04 | One internal model (IR) compiled from schema drives everything               | 194                |
| DAT-01 | PostgreSQL and MariaDB are equals; no other databases                        | 187                |
| TEN-01 | Workspace is the tenant boundary                                             | 155                |
| FND-03 | Small core; features are plugins                                             | 155                |
| TEN-03 | Control plane is a separate database with a system workspace                 | 138                |
| DAT-05 | Stable IDs for collections and fields                                        | 129                |
| TEN-02 | Shared or isolated placement with one data model; workspace\_id in every key | 122                |
| IDN-01 | Authentication realms: shared or split user systems                          | 121                |
| FND-04 | Plugins provide and require versioned capabilities, with contract tests      | 120                |
| DAT-07 | Transactions are retryable closures without outside effects                  | 115                |
| DAT-11 | One condition language, run in SQL or memory                                 | 110                |
| BEH-01 | Every change is an action with one definition; reading is not                             | 109                |
| DAT-13 | One commit record per change feeds audit, events and history                 | 107                |
| FND-06 | One dependency direction: applications, edges, plugins, core                 | 102                |

## Not agreed yet, with the widest impact

These are our recommendations. Reviewing them in this order settles the most at once.

| ID     | Decision                                                                   | Status       | Decisions affected |
| ------ | -------------------------------------------------------------------------- | ------------ | ------------------ |
| UCS-04 | Exact decimal and money are core field types                               | Recommended  | 71                 |
| DAT-16 | Fixed field catalog; values both engines cannot store exactly are rejected | Recommended  | 70                 |
| TRU-01 | Secrets are write-only fields with a replaceable key store                 | Recommended  | 69                 |
| EVO-09 | Minimum platforms: Node.js 26, PostgreSQL 16, MariaDB 11.8                 | Recommended  | 54                 |
| DAT-39 | Core uses Temporal types and calculates time buckets itself                | Recommended  | 47                 |
| SHR-01 | Queries, automation, jobs and AI have per-workspace limits                 | Recommended  | 47                 |
| SHR-06 | Outbox rows stay until the job completes, then seven days                  | Needs a test | 45                 |
| BEH-12 | Leases with claim tokens; handlers must tolerate repeats                   | Recommended  | 44                 |
| TEN-14 | One limits service: rate, concurrency and stock                            | Recommended  | 43                 |
| BEH-13 | Timers are replaceable rows that become jobs when due                      | Recommended  | 43                 |
| FND-10 | The plugin manifest is static data, readable without running plugin code   | Recommended  | 34                 |
| SHR-02 | All limits live in one catalog with ID, default and ceiling                | Recommended  | 32                 |

## Safe to change

83 open decisions affect nothing else, so they can change at any time. Their last column in the register is blank.

## How to change a decision

1. Look it up in the register.
2. Read its direct effects first. If they still hold, the indirect ones usually do too.
3. Change the decision and every page that cites its ID.
4. Run its tests again if it has any.
