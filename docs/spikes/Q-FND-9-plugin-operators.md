# Spike: do plugin operators give the same answer everywhere?

Decision: FND-19     Result: not run yet     Date: 2026-12-22

## Question and pass mark

> Can a plugin operator give different results on each engine?

> Write three operators as a plugin (box contains point, ranges overlap, unit-aware compare). Run 10,000 generated cases each on PostgreSQL 16, MariaDB 11.8 and in memory. Pass: no difference, and at least one deliberate mistake per operator is caught.

How the mark is read, fixed before the first run:

- **A case** is one stored value, one argument, and the answer to the operator and to its opposite (`not`). Every version must give both answers, used as a filter.
- **No difference:** all three versions agree on all 10,000 cases of each operator. One disagreement is a miss.
- **Fair cases:** at least 20% of the cases of each operator are true, 20% false, and 10% on an edge (equal, or one last digit away). A stored value is missing in 10%. An argument is never missing: its schema refuses that before an operator runs.
- **The values:**
  - Box: latitude and longitude as `decimal(9,6)`, on both sides of zero, at the poles and at 180 degrees. At least 10% of the boxes cross the date line.
  - Ranges: UTC times with milliseconds. At least 10% of the stored ranges and 10% of the arguments have no end, and about 5% of each are empty (they end where they start). For an empty range the engines are only compared; which answer is right is not judged.
  - Amounts: `decimal(20,6)`, at least 40% negative and 10% with 11 or more digits before the point. No floating point is stored: the field catalog has none.
- **The conversions:** all 41 pairs of g, kg, lb, oz; m, cm, in, ft; K, °C, °F, with at least 100 cases for each pair. In at least 40% of the cases the converted amount has more than 6 digits after the point, so a version that rounds would show. About 5% compare a mass with a length or a temperature, which is false.
- **Answers by hand:** 21 cases have an answer that was written by hand, because three versions by one author can be wrong together. One wrong answer is a miss.
- **A mistake is caught** when it is put into one version only and at least one of the same 10,000 cases then differs. All mistakes are listed, also those that were not caught.
