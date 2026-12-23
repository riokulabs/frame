# ADR 0004: Fields that a plugin adds are columns of the same table, 20 at most unless the app says more

Status: accepted, 2026-12-23

Register ID: FND-13 (changed, from "Needs a test" to Recommended)

Replaces: the first text of FND-13, "Plugins may add fields to other collections, stored in the same table"

## What made us decide

A plugin may add a field to a collection of another owner, such as `skip` that `csat` adds to `ticket`. Where that field stands had to pass a test first, Q-FND-2: on 10 million tickets, adding columns may stop writes for less than 1 second, and a list may become at most 10% slower with 100 added columns. If not, each plugin was to get a side table.

The test failed, and in a way that does not lead to side tables either:

| What was measured, on a quiet computer                   | PostgreSQL 16            | MariaDB 11.8             |
| -------------------------------------------------------- | ------------------------ | ------------------------ |
| Longest write while columns were added                   | 0.07 s                   | 0.35 s                   |
| List with up to 20 filled added columns                  | no loss beyond the noise | no loss beyond the noise |
| List with 50 filled                                      | +29 and +111%            | no loss seen             |
| List with 100 filled                                     | +130 and +209%           | +304 and +282%           |
| List with 100 empty                                      | no loss seen             | no loss seen             |
| List that shows one field from a side table              | -4 and -13%              | +5 and +22%              |
| List that shows one field from each of three side tables | +92 and +55%             | +130 and +111%           |

All of that is for a table that is larger than the memory of the database. Where it fits, the test gave no clear answer: single rounds lay too far apart. So it does not show that 100 filled columns are free there. The whole report is Q-FND-2 in `docs/spikes`.

## Options

| Option                                                      | For                                                                                                              | Real cost                                                                                                                                                             |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Columns, with a limit of 20 that the app can raise (chosen) | No join, one version for the record, and one index can cover fields of both owners. No loss was seen up to there | Five plugins with five fields each are already too many, so an app may have to decide. With 20 filled ones, the table on PostgreSQL was twice as large                |
| Columns, up to 100 as planned                               | No app ever has to decide                                                                                        | A large app becomes two to four times slower in its lists, and nobody told it                                                                                         |
| One side table for each plugin                              | A list that shows no added field loses nothing. A plugin is easy to remove                                       | A list that shows fields of three plugins takes about twice as long, already with few fields. No index covers both tables, and each filter and condition needs a join |
| Columns up to the limit, then a side table                  | No app ever has to decide                                                                                        | Both ways have to be built and tested, and a field changes its place with the order in which plugins came. The side table is slow just for the apps with many plugins |

## Decision

1. A field that a plugin adds stands as a column in the table of the collection.
2. A collection has at most 20 added fields, from all enabled plugins together. More gives `schema.too_many_fields`, which names each plugin with its number of fields. Every added field counts, because nobody knows beforehand which ones will be filled.
3. The app can raise the limit for one collection by name in `app.config.json`, to 100 at most. The error says so, and says what it costs. A plugin cannot raise it.
4. Beyond that, and for anything with many fields, a plugin has a collection of its own with a relation to the record.
5. A grant for the collection does not cover an added field, neither for reading nor for changing, until somebody names the field in a role (S-025.3). A lock holds for added fields as for all others (ADR 0003).
6. Adding a column waits for its lock at most 1 second and then tries again (RFC 19). In the test, writes stood still for as long as a change waited behind an open transaction, up to its limit of 3 seconds.

## What this affects

| Decision | Still holds? | Why                                                                                       |
| -------- | ------------ | ----------------------------------------------------------------------------------------- |
| DAT-45   | Yes          | The column keeps its name, the key of the plugin and the field                            |
| FND-14   | Yes          | One history of migrations for the app. An added field is one more column in it            |
| DAT-46   | Yes          | It does not rest on FND-13. What only the plugin keeps still stands in its own collection |

DAT-45 and FND-14 hold, so what rests on them does too.

RFC 1, 2 and 5, the page on fields and the risk R-FND-4 change with this. Open work, which follows: the specs that wait for this test (S-020, S-021 with its limit of 100, S-023, S-027, S-047, S-054), and an RFC for added fields in the model, the tables, migrations and actions. RFC 13 and 14 leave them out until then.

## What was not tested

- **Galera.** A change of a table runs on every node one after the other with all writes. It is instant there too, but nobody measured it. That has to happen before the first release.
- Between 20 and 50 filled columns on PostgreSQL. The limit is the last number that was seen to be fine, not the edge.
- Whether the number of columns costs something, or only their size. Empty ones cost nothing, so it is probably the size. Twenty long texts would then cost more than the twenty fields of the test.
- **Fields of a disabled plugin.** They do not count, but their columns and values stay in the table (RFC 5). An app that disables a plugin with 20 filled fields and enables another with 20 has 40 filled columns and gets no error.

## What would change our mind

- On Galera, adding columns stops writes for 1 second or longer.
- Apps with several plugins raise the limit as a rule, and their lists stay fast. Then 20 is too low.
- A list with 20 added fields turns out more than 10% slower than without, on a real app whose data does not fit in memory. Then the limit goes by size and not by number.
