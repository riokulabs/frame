# Spike: do plugin operators give the same answer everywhere?

Decision: FND-19     Result: not run yet     Date: 2026-12-22

## Question and pass mark

> Can a plugin operator give different results on each engine?

> Write three operators as a plugin (box contains point, ranges overlap, unit-aware compare). Run 10,000 generated cases each on PostgreSQL 16, MariaDB 11.8 and in memory. Pass: no difference, and at least one deliberate mistake per operator is caught.

How the mark is read, fixed before the first run:

- **A case** is one stored value, one argument, and the answer to the operator and to its opposite (`not`). Every version must give both answers, used as a filter.
- **No difference:** all three versions agree on all 10,000 cases of each operator. One disagreement is a miss.
- **Fair cases:** at least 20% of the cases of each operator are true, 20% false, and 10% on an edge (equal, or one last digit away). A stored value is missing in some of them.
- **A mistake is caught** when it is put into one version only and at least one of the same 10,000 cases then differs. All mistakes are listed, also those that were not caught.
