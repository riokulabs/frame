# Spike: do plugin operators give the same answer everywhere?

Decision: FND-19 Result: passed Date: 2026-12-22

**Passed.** Three operators, written as a plugin would, gave the same answers on PostgreSQL, on MariaDB and in memory in 30,000 cases. Of 23 deliberate mistakes, 22 were caught.

**"Passed" is about equal answers, not about safety.** An operator of a plugin is SQL of the plugin's own, so it can get around the filter that keeps workspaces apart. FND-19 needs an answer to that.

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

## What was run

- PostgreSQL 16.16 and MariaDB 11.8.10, one server each with one processor core and 2 GB, on a computer with 16 cores that did other work at the same time. Nothing here depends on speed. Node.js 24.18.
- Each operator is one function that builds SQL from typed parts, and one that calculates in memory with whole numbers. The framework's part around it adds "a missing value is false", and makes `not` the opposite. It looks only at the first column of a value: one that is half missing, such as a point without a longitude, was not in the cases. SQL then calculates with "unknown". For a box with latitudes from 0 to 10, a point at latitude 5 is found neither by the operator nor by `not`, but one at latitude 50 is found by `not`. So under `not`, a half-missing value can be let through.
- 10,000 cases for each operator, with a fixed seed. Every case was asked as a filter on its row, once for the operator and once for `not`. In addition 100 arguments of each operator were asked as a filter over all 10,000 rows.

## Results

| Part of the mark                                 | Box contains point | Ranges overlap | Compare with units | Met |
| ------------------------------------------------ | ------------------ | -------------- | ------------------ | --- |
| Cases that differ, PostgreSQL and memory         | 0 of 10,000        | 0 of 10,000    | 0 of 10,000        | yes |
| Cases that differ, MariaDB and memory            | 0 of 10,000        | 0 of 10,000    | 0 of 10,000        | yes |
| Wrong answers against those written by hand      | 0 of 6             | 0 of 7         | 0 of 8             | yes |
| Filters over all rows that differ, each database | 0 of 100           | 0 of 100       | 0 of 100           | yes |
| At least one deliberate mistake caught           | yes                | yes            | yes                | yes |

**The cases were fair,** as the mark asks:

| Share                | Box   | Ranges | Units |
| -------------------- | ----- | ------ | ----- |
| True                 | 55.6% | 35.0%  | 31.5% |
| False                | 44.4% | 65.0%  | 68.5% |
| On an edge           | 60.1% | 32.2%  | 50.1% |
| Stored value missing | 10.0% | 10.0%  | 10.0% |

- Box: 16.1% of the boxes cross the date line.
- Ranges: 20.2% of the stored ones and 11.8% of the arguments have no end, 4.1% and 4.5% are empty.
- Units: 49.5% of the stored amounts are negative, and 15.0% of the cases have an amount with 11 or more digits. All 41 pairs occur, the rarest 160 times. In 43% of all cases the converted amount has more than 6 digits after the point. 6.6% compare different kinds, such as a mass with a length.

**Deliberate mistakes,** each put into one version only, with the number of cases that then differed:

| Operator | Mistake                                     | PostgreSQL | MariaDB | Memory |
| -------- | ------------------------------------------- | ---------- | ------- | ------ |
| Box      | The upper edge does not belong to the box   | 1,056      | 1,056   | 1,056  |
| Box      | The date line is forgotten                  | 351        | 351     | 351    |
| Box      | Numbers with 32 bits                        |            |         | 784    |
| Box      | The argument is sent without a type         |            | **0**   |        |
| Ranges   | Ranges that only touch count as overlapping | 666        | 666     | 666    |
| Ranges   | A range without an end is forgotten         | 1,125      | 1,125   | 1,125  |
| Ranges   | Milliseconds are cut off                    |            |         | 759    |
| Units    | Units are not converted                     | 1,562      | 1,562   | 1,562  |
| Units    | The converted amount is rounded to 6 digits | 967        | 967     |        |
| Units    | Different kinds are not told apart          | 596        | 596     |        |
| Units    | Floating numbers                            |            |         | 362    |

**One mistake was not caught:** on MariaDB, a coordinate that is sent as text without a type. MariaDB then compares as floating numbers, and those are exact enough for 9 digits. For amounts with up to 20 digits that would not be so. That was not tried.

## What was not tested, and why

- Other operators. Three of them say that it can be done, not that every operator will be right.
- Galera: it is the same MariaDB code that answers a filter.
- Whether an index is used, and speed. The mark does not ask for them.
- The operators and their tests have one author. The 21 answers by hand are the only check from outside the code.

## What this means

- A plugin operator can give the same answer everywhere, if it is built from typed parts and calculates with whole numbers.
- It is not so by itself. The mistakes in the table that were caught give wrong answers without an error. So the same generated test belongs into the kit for plugin authors: it found all but one of them.
- A type for every argument should not be left to the author, because the test does not notice when it is missing.

## How to repeat it

Write each operator as SQL with parameters and as a function in memory. Generate 10,000 pairs of a stored value and an argument with a fixed seed and the shares above. Store the values in one table for each database, read them back and compare them. Then ask each case as `WHERE id = ? AND <operator>` and as `WHERE id = ? AND NOT <operator>`, and compare with memory. Repeat with each mistake.
