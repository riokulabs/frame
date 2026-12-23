# Spike: how many databases can one release migrate?

Decision: OPS-10 Result: not run yet Date: 2026-12-22

## Question and pass mark

> How many databases can one deployment migrate in a normal release?

> Create 1,000 databases on two servers, run a 5-step expand release and kill the runner twice. Pass: under 15 minutes, every database on the right version, and no step applied twice. Use PostgreSQL 16 or MariaDB 11.8 as applicable.

How the mark is read, fixed before the first run:

- **Both engines,** one after the other: 1,000 databases on two servers, 500 on each. Both must pass. Each database has 20 tables. The largest has 5,000 rows, and in 10 of the databases 1 million.
- **The five steps** of the release: a new table, an optional field, a field with a fixed default, an index built without blocking writes, and one change of data that adds 1 to a number in a settings row.
- **The order of the design:** one database first, then 1%, 10% and the rest. 10 databases at once and 2 for each server, which allows 4 at once with two servers.
- **The kill:** the runner gets a hard stop once during the 10% and once during the rest. A new one starts at once, but may work only 60 seconds after the old one died (S-027). That waiting counts.
- **The journal** is saved in one transaction with the change where the database can do that. On PostgreSQL these are four of the five steps, all but the index. On MariaDB it is only the change of data, because each change of a table is final at once.
- **Kills at the dangerous point,** in a run of its own with 20 databases: the change is made, and the journal does not know it yet. This point exists for the index on PostgreSQL and for the four changes of tables on MariaDB. The runner is stopped exactly there, once for each. For the other steps it is stopped after the change and before the commit. For all five it is also stopped just before the change. This run has no time limit; the other parts of the mark hold for it.
- **Under 15 minutes:** from the first start to the end of the last database, all waiting included.
- **The right version:** compared with the tables, fields and indexes that the database itself reports, not with the journal. An unfinished index is a miss. In 10 of the 1,000 databases somebody writes during the release, 5 times a second; an error there is reported. Two servers on one computer share its disk, which makes the time longer.
- **Applied twice:** judged for each database and each step, never from a total. The change of data: the number in the settings row is not exactly one higher. The four changes of tables: each database keeps a list of the changes that succeeded in it, which the runner does not write. On PostgreSQL an event trigger in each database writes it; on MariaDB it is taken from the binary log, which holds only the changes that worked, each with its database. The log of statements also holds the refused ones, so it is used only to find those. A step that stands in the list twice is a miss. So is a repeat that the server refused because the change was there already, unless the runner looked first and left the step out.
- **The test itself:** a runner that writes its journal only after the last step must be caught applying a step twice.
