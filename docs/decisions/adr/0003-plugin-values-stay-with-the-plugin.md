# ADR 0003: A value that a plugin keeps about a record stays in the plugin's own collection

Status: accepted, 2026-12-22

Register ID: DAT-46 (changed, from "Needs a test" to Recommended)

Replaces: the first text of DAT-46, "Managed fields: only code of the owner writes them, even on a locked record"

## What made us decide

A plugin may want to show a value on a record that is not its own, such as a customer's score on a closed ticket. Managed fields were to make that possible. They had to pass a test first, Q-DAT-25: 10 clients edit one record while a
plugin writes its managed field 1,000 times, on PostgreSQL 16 and MariaDB 11.8. No edit was allowed to fail because of such a write.

The test failed on that point. No value was lost, and the lock never refused a managed write. But an edit that names the full `version`, as HTTP does with `If-Match`, was refused with nothing but managed writes in between: 1,580
times on PostgreSQL and 987 times on MariaDB, in 3 runs each. Edits that name `edit_version` were never refused for that reason. For this case, the test itself named the way out: the value stays in the plugin's own collection.

## Options

| Option                                                                                    | For                                                                                                           | Real cost                                                                                                                                                                                                                      |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The value stays in the plugin's collection (chosen)                                       | No new kind of field and no exception to the lock. A write of the plugin never disturbs an edit of the record | A list of tickets that shows, filters or sorts by the score needs a join, and no index covers both tables. Two plugins cannot share such a value. Whoever has the right to change the plugin's collection can change the value |
| Managed fields with a smaller promise: only edits that name `edit_version` are left alone | Lists stay simple and fast, and nobody but the plugin's code can change the value                             | A client that uses `If-Match` has to read again and repeat, each time a plugin wrote. Every write path has to know which code is running, also in hooks and nested actions                                                     |
| Managed fields that leave `version` alone                                                 | No edit is disturbed                                                                                          | The `ETag` stays the same although the record shows something else, so caches serve an old score. Not tested                                                                                                                   |

## Decision

1. There are no managed fields. `managed` is an unknown key in a schema file.
2. A value that a plugin keeps about a record of another owner stands in a collection of that plugin, with a relation to the record. **This does not reserve it for the plugin's code.** The collection has the actions `create`, `update` and `delete` like any other, and actions of the app may write it too. Access rules decide who may do that: a person whose role includes `csat.survey.update` can turn a score of 1 into 5. The history shows who did it.
3. A field that a plugin adds to a collection of another owner (FND-13) is not a managed field, and a lock holds for it too. Who may read and change it is in S-025.3: a grant for the collection does not cover it until somebody names it. ADR 0004 says where it stands.
4. An action that changes a record and also adds one that points to it locks the first before it adds the second. In the test, the other way round was refused by deadlocks: 23 of 40 on PostgreSQL after 3 repeats.

## What this affects

No decision depends on DAT-46. Those it rested on:

| Decision | Still holds?                  | Why                                                                                                                                                   |
| -------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| FND-13   | Yes, and still needs its test | DAT-46 no longer rests on it. Added fields lose one use, not their purpose                                                                            |
| DAT-19   | Yes                           | `edit_version` stays for counters and tags. The order of the two assignments was confirmed by the test                                                |
| DAT-29   | Yes                           | The data package still enforces ownership of records and of fields that a connection owns                                                             |
| BEH-04   | Yes                           | For actions, a lock now has no exception but the transitions that leave it. Erasing personal data must not stop at a lock; its own design settles how |

RFC 1, 2, 3 and 5 and the worked example follow in the same change. The pages on fields, writes and states, and the list of tests, are open work and follow right after it. S-020, S-021 and S-022 already leave managed fields out.

## What would change our mind

- Two plugins of ours need to sort or filter a list by such a value, and the join takes longer than 100 ms on 1 million records.
- Clients that use `If-Match` turn out to repeat an edit by themselves. Then the second option costs little. Adding it later breaks no app.
