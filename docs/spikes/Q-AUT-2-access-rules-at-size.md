# Spike: do the limits for access rules hold at size?

Decision: AUT-12     Result: not run yet     Date: 2026-12-22

## Question and pass mark

> Do the limits hold with relation conditions, several languages and larger data?

> Use 10 million records in 100 workspaces, 20 merged conditions that each cross one relation, on both engines. Pass: a page of 50 under 50 ms and an approximate count under 200 ms at the 95th percentile. If it fails, lower the limits or require a stored access column.

How the mark is read, fixed before the first run:

- **Databases:** PostgreSQL 16 and MariaDB 11.8, one server each, 10 million tickets on each. One workspace has 1 million, one 500,000, and 98 share the rest equally. Measured in the largest and in an ordinary one.
- **20 conditions:** 20 grants with different conditions, joined by "or". Each asks for a value of a related record: four conditions on each of five relations (project, customer, product, site, team). They are what is left after merging: no two could be joined to one.
- **Three readers**, because the number of allowed records decides the cost: one may see about half of the tickets, one about 1%, one about 1 in 10,000. All three must meet the limits. A reader who sees little is ordinary, not an edge case.
- **Page of 50:** the newest tickets first, then the ID. With the filter "open" and without.
- **Approximate count:** the design has only the capped count, exact up to 10,000. That is measured.
- **95th percentile:** over 200 different reads of each kind after warm-up, one reader at a time. A kind whose reads take longer than 5 seconds is stopped after 20 and counts as missed.
- **One form of SQL,** written before the run and used for all three readers, both engines and both workspaces: the tickets, joined to nothing, with the 20 conditions as `EXISTS` on the related record, joined by "or", and the list's sort and limit on the outside. If it misses, that is the result. Other forms may be tried afterwards; they are findings and do not change it.
- **Different reads:** 200 readers of the same kind, each with other values in the 20 conditions, and each at another place in the list: half read the first page, half a page that starts at a random ticket. No read is sent twice.
- **Correct:** for each kind, the allowed records of 20 reads are compared with a second calculation that does not use the conditions in SQL.
- **Several languages:** the mark names no number for them. Reading with languages is measured in Q-DAT-3, with one record rule, and 20 conditions together with languages are measured nowhere. So with all numbers met the result is "partly tested", and the first line of the report says so.
- **The test itself:** with one of the 20 conditions left out, the comparison must fail.
