# S-047: See what the framework costs in speed

Status: accepted

**Three parts wait for a test:** a second language (DAT-22), fields that a plugin adds to a collection of another owner (FND-13), and on
MariaDB workspaces with a database of their own (TEN-13). Nobody
builds these parts before. The rest can be measured once the stage Data is done.

## Purpose

Do access rules, history and workspaces make everything slow? Whoever chooses a framework can run one small app and see: first the cost
that is always there, then that of each part they can choose.

The app has the collections `ticket`, `message`, `customer` and `team` of RFC 1, and exists three times:

- **The framework:** built with it, with nothing chosen.
- **By hand, equal:** written on a plain database library, and doing the same: workspaces, access rules, checks of values, versions,
  history, and events saved with the data.
- **By hand, bare:** the same without access rules, versions, history and events. It shows what these cost anybody.

An **operation** is one of five: open a ticket, list 50 open tickets with customer and team, create a ticket, change a ticket, add a
message. A **ratio** is the time of one app divided by that of another for the same operation, with the database included. "Limits" says
how it is measured.

Follows SHR-07, DAT-13, DAT-19, AUT-02, TEN-02, BEH-02, FND-12 and the page on performance budgets.

## Stories

### S-047.1: Trust that both sides do the same

As an app developer, I know that the equal app does the same work, so that the ratio means something.

Acceptance criteria:

- Given the same data, when each operation runs once in the framework and in the equal app, then the answers are the same. Afterwards both
  have the same records, and the same history: who, when, which record, which field, old and new value. Only IDs and times may differ
- Given a person who may not read tickets, a ticket of another workspace, a missing `subject`, or an old version, when an operation runs,
  then both refuse it, and neither has saved anything
- Given one of these results differs, when I start the comparison, then it stops with `compare.not_equal`, names the operation and the
  difference, and measures nothing
- Given an app by hand needs more queries for an operation, or reads more rows, than the app before it in the list above, when I start the
  comparison, then it stops with `compare.not_fair`, and names both numbers: a slow app by hand would make the framework look good

### S-047.2: See the cost that is always there

As an app developer, I see how much slower the framework is than code by hand, so that I can decide whether it is worth it.

Acceptance criteria:

- Given the comparison ran, when I read the result, then each operation has for all three apps the median and the 95th percentile in
  milliseconds, the time inside and outside the database, and the number of queries
- Given the framework and each of the others, when I read the result, then it has the ratio with its interval, and beside it the ratio of
  the time outside the database alone: a slow database can hide slow code
- Given the ratio to the equal app, when its whole interval is at most 1.5, then the operation is "met". If the whole interval is above,
  it is "missed", and otherwise "unclear". Those that are missed or unclear stand first
- Given the ratio to the bare app, when it is shown, then it says what the bare app leaves out, and gives no "met"

### S-047.3: See what each chosen part costs

As an app developer, I see the cost of each part that I can turn on, so that I pay only for what I need.

Acceptance criteria:

- Given a part from the list in "Limits", when it is turned on alone, then the result shows for each operation the ratio of the framework
  with it to the framework without it
- Given all parts are turned on together, when it is measured, then this has a row of its own
- Given a part is turned on for `ticket` alone, when a customer is opened or changed, then that ratio is shown too. If its whole interval
  is above 1.1, the part is marked "also slows down what does not use it"
- Given a part does not exist yet, or waits for a test, when the result is shown, then it says so in place of a number

### S-047.4: Repeat it

As an app developer, I can run it on my own machine, so that I need not believe anybody.

Acceptance criteria:

- Given the released code and an empty database, when I start it with one command, then it creates the data, checks, measures and shows
  the result. The same release always creates the same data
- Given the framework is measured against itself, when a run starts, then no operation has its whole interval above 1.1 or below 0.91, which
  is 1 divided by 1.1. With a delay of 15% added to one side, each has it above 1.1, and with the delay on the other side, below 0.91.
  Otherwise the run ends with `compare.unreliable`, and gives no ratio
- Given the result, when I read it, then it names the versions of the framework, Node.js and the database, the database settings, the size
  of the data, processor, memory, the time of the run, and what the framework against itself gave
- Given any result or error, also one that comes from the database, when it is shown, then it holds no name of a person or computer, no
  path, address or password
- Given a database with other settings than those that come with the comparison, or with less memory for its data than all three apps
  need, when I start it, then it fails with `compare.wrong_settings`, and names each. Otherwise one person measures the disk and another
  the memory
- Given a database that holds anything the comparison did not create, when I start it, then it fails with `compare.database_not_empty`,
  and nothing in it was changed
- Given a run is going on, when a second one starts on the same database, then it fails with `compare.busy`, and the first goes on
- Given a run ended, was stopped, or gave up because one request took more than 30 seconds (`compare.timeout`), when I start again, then
  it begins anew, and nothing of the first is in the result

## Limits

- **Parts that can be chosen:** a rule that depends on a related record; a field that the person may not read; the exact total of a list;
  a plugin that checks each change before it is saved; workspaces with a database of their own; a second language; fields that a plugin
  adds.
- **Data:** 1,000,000 tickets with 2 messages each, 100,000 customers and 1,000 teams, in 100 workspaces. One of them holds 20% of all,
  and the others have equal shares. A fifth of the tickets is open. The framework and the equal app also have the history of these
  records.
- **A pair** is 25 requests to one app and the same 25 to the other, each on its own copy of the same records, taken from all workspaces
  by their size. Who goes first changes from pair to pair. This holds for every ratio in this spec.
- **The ratio** is the median over all pairs, where each pair compares the medians of its two sides. The interval is that of 95%.
- **How long:** after warming up, always 200 pairs, so 5,000 requests for each side. No ratio ends earlier, also when it looks clear: the
  check of the method and the results are measured with the same number.
- **Equal for all:** machine, database, settings, indexes and number of connections. One request at a time.
- **If several errors apply,** the first of these is given: `compare.busy`, `compare.database_not_empty`, `compare.wrong_settings`,
  `compare.not_equal`, `compare.not_fair`, `compare.unreliable`.
- **The apps by hand** are public like the framework. Somebody who did not write them looks for a faster way before each release that
  shows a result.
- **Before it starts,** it says how much disk it needs and about how long it takes. There is no sign-in: whoever has the database can run
  it.
- **1.5, 1.1 and 15%** come from the page on performance budgets. None has been measured. The data, 25, 200 and 30 seconds are
  first values, to be corrected after the first run.
- **What the result does not say:** how fast other apps, sizes or machines are, or what happens with many requests at once.

## Both databases

Each has its own result. They are never put into one number, or compared with each other.

## Not included

- The same app over HTTP, and beside one that is built on another framework: S-066.
- Many requests at once, clusters, and larger data: the load tests of SHR-07 do that.
- Drafts, which come later, and stopping a change that makes the framework slower.
- Publishing a result.

## Open questions

None.
