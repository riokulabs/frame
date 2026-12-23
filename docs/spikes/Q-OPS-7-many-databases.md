# Spike: how many databases can one release migrate?

Decision: OPS-10     Result: not run yet     Date: 2026-12-22

## Question and pass mark

> How many databases can one deployment migrate in a normal release?

> Create 1,000 databases on two servers, run a 5-step expand release and kill the runner twice. Pass: under 15 minutes, every database on the right version, and no step applied twice. Use PostgreSQL 16 or MariaDB 11.8 as applicable.

How the mark is read, fixed before the first run:

- **Both engines,** one after the other: 1,000 databases on two servers, 500 on each. Both must pass. Each database has 20 tables. The largest has 5,000 rows, and in 10 of the databases 1 million.
- **The five steps** of the release: a new table, an optional field, a field with a fixed default, an index built while people work, and one change of data that adds 1 to a number in a settings row.
- **The order of the design:** one database first, then 1%, 10% and the rest. 10 databases at once and 2 for each server, which allows 4 at once with two servers.
- **The kill:** the runner gets a hard stop once during the 10% and once during the rest. A new one starts at once, but may work only 60 seconds after the old one died (S-027). That waiting counts.
- **Under 15 minutes:** from the first start to the end of the last database, all waiting included.
- **The right version:** compared with the tables, fields and indexes that the database itself reports, not with the journal. An unfinished index is a miss.
- **Applied twice:** the number in the settings row is not exactly one higher, or the log of the server shows the same change of tables succeeding twice in one database. A repeat that the server refuses because the change is there already also counts, unless the runner looked first and left the step out.
- **The test itself:** a runner that writes its journal only after the last step must be caught applying a step twice.
