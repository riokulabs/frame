# Spike: does layered reading stay fast with locale fallback?

Decision: DAT-22 Result: not finished, the times are missing Date: 2026-12-22

**State:** the answers are right on both databases, with IDs as DAT-08 wants them. The times, which the mark is about, are not measured yet.

## Question and pass mark

> Does layered reading stay fast with separate shared and localized tables plus locale fallback?

> 200,000 documents, 5 locales, 3 layers, whole-row fallback across 3 locales. Filter on a shared field and sort on a localized one, with one record rule. Pass: median first page under 50 ms and capped count under 100 ms on PostgreSQL 16 and MariaDB 11.8. If it fails, filter and sort on the requested locale's row only, and keep fallback for display.

How the mark is read, fixed before the first run:

- **The data:** one workspace. Every document is published in English; German 60%, French 45%, Spanish 30%, Dutch 15%. 10% have a draft and 3% a release row, for the shared part, for one or more locales, or both. 1% have a deletion marker in a layer.
- **The read:** all three layers, and three languages in order. Two orders are measured: German, French, English, and Dutch, German, English. With Dutch first, most titles come from a fallback. The layers are resolved within a locale before the next locale is tried.
- **The filter:** one shared field, equal to a value that 50%, 10%, 1% or 0.1% of the documents have. **The record rule:** the document's team is one of the reader's teams, which holds for 30%. **The sort:** the title in the row that the reader sees, then the ID.
- **First page:** 50 records. **Capped count:** stops at 10,000, the cap in the design.
- **Fast:** for each of the four filter values and both orders of languages, the median of 200 reads after warm-up, one reader at a time. All sixteen medians of an engine (eight for the page, eight for the count) must be under the limit. The 95th percentile is reported beside it.
- **Two ways to write the SQL** are measured: one query with `NOT EXISTS` for layer and locale together, and one branch for each locale, merged. On one database, one and the same way must meet the limit for all filter values and both orders. The two databases may use different ways, because the framework writes the SQL for each of them; the report says so if they do. No hint is given to the database.
- **Correct first:** on 2,000 generated documents both ways must give the same records, order, locale and count as a plain calculation in memory, for 300 different reads. The languages of a read are one to three of the five, in any order, so some documents have none of them. Half of the titles come from a short list: equal ones, and ones that a language, upper case, a space at the end or an emoji would sort in another way. The right order is by the bytes of UTF-8. A wrong answer is a miss, however fast.
- **The test itself:** without the layer rule for the locale rows, the comparison must fail.

## Results so far: the answers

PostgreSQL 16.16 and MariaDB 11.8.10, 2,000 documents, 300 different reads for each row of the table. 290 of the 300 reads found something, and 207 had equal titles in the result.

| Way to write the SQL                   | IDs       | Wrong, PostgreSQL | Wrong, MariaDB |
| -------------------------------------- | --------- | ----------------- | -------------- |
| One query                              | version 4 | 0 of 300          | **200 of 300** |
| One branch for each locale             | version 4 | 0 of 300          | **200 of 300** |
| One query                              | version 7 | 0 of 300          | 0 of 300       |
| One branch for each locale             | version 7 | 0 of 300          | 0 of 300       |
| Either, layer rule left out on purpose | version 7 | 122 of 300        | 122 of 300     |

**The first run was wrong on MariaDB, and the reason is the test data.** The records had IDs of version 4. MariaDB sorts a `uuid` column of versions below 6 with its parts turned round, so records with equal titles come in another order than on PostgreSQL. In all 200 reads this was the only difference: same number, same titles in the same order, right locale. DAT-08 says that IDs are of version 7. With those, the same reads were repeated on both databases, and all were right. How the mark is read did not name the version of the IDs. The repeat was decided after the first result was seen.

**This matters outside of the test too:** if a record can ever have an ID of another version, for example from an import or from a client, then lists with equal values are sorted differently on the two databases.

## Not measured yet

The sixteen medians on each database, with 200,000 documents. That needs a quiet computer.
