# Spike: does row-level security block the text index?

Decision: DAT-34, TEN-02 Result: not run yet Date: 2026-12-22

## Question and pass mark

Q-DAT-18. Does PostgreSQL row-level security block the text index?

> Run the same query as a non-owner role with the policy on the search table, then on records only. Inspect plans at 5 million rows. Pass: the chosen layout uses the text index, and cross-workspace leak tests return zero rows even when the caller omits its workspace condition.

How the mark is read, fixed before the first run:

- **The chosen layout** is the one that DAT-34 describes: the policy is on the records table only, and the search table has an explicit workspace condition.
- **Uses the text index:** the plan of every query kind reads the text index of the search table, and never the whole search table. Checked for rare and common words, two words, a prefix, a small workspace and the largest one.
- **Leak tests:** the whole search query, which joins the search table to the records, run as a role that is neither owner nor superuser, without its workspace condition, returns no row of another workspace. The same when the workspace setting is missing. One row is a miss.
- **The search table alone** has no policy in this layout. What a query on it alone returns without a workspace condition is measured and reported apart. It counts as a miss of the mark's second half if the caller can run such a query.
- PostgreSQL 16, 5 million rows, 1,000 workspaces.
