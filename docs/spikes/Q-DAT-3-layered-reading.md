# Spike: does layered reading stay fast with locale fallback?

Decision: DAT-22 Result: failed Date: 2026-12-23

**In short:** the answers are right on both databases, with IDs as DAT-08 wants them, but the reads are too slow. On neither database does one way to write the SQL stay under the limits for all filters. The fallback in the mark is not measured yet; how it will be measured is fixed below.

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

## Results: the answers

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

**One rule was read in another way than the story has it.** In this test, a deleted text in a language hides the document for its reader. S-044.1 says that the reader then gets the next language. The right answers above are right by the rule of the test. This concerns the 1% of documents with a deletion marker, too few to bring the times under the limits. The next runs follow the story.

## Results: the times

200,000 documents, which gave 217,287 shared rows and 534,742 localized rows. PostgreSQL 16 and MariaDB 11.8 in containers with 4 processors and 8 GB each, and 2 GB of memory for the database's own cache. One reader at a time, on a computer with 32 logical processors. During the whole run, a Node.js test that hung and had nothing to do with this one kept one processor busy. About 90% of the computer was idle.

Milliseconds: the median, and in brackets the 95th percentile. The limit for the median is 50 for the first page and 100 for the count. Bold: missed.

**PostgreSQL 16**: one query met 8 of 16, one branch for each locale 11 of 16.

| Read         | First language | Filter keeps | One query         | One branch for each locale |
| ------------ | -------------- | ------------ | ----------------- | -------------------------- |
| First page   | German         | 50%          | **119.1 (125.2)** | 10.0 (10.8)                |
| First page   | German         | 10%          | **96.2 (104.4)**  | **164.2 (175.2)**          |
| First page   | German         | 1%           | 10.6 (11.4)       | 18.4 (20.7)                |
| First page   | German         | 0.1%         | 1.9 (2.4)         | 5.0 (5.4)                  |
| First page   | Dutch          | 50%          | **115.8 (125.8)** | 9.4 (10.1)                 |
| First page   | Dutch          | 10%          | **96.1 (105.2)**  | 24.3 (27.1)                |
| First page   | Dutch          | 1%           | 10.1 (11.0)       | 18.4 (20.9)                |
| First page   | Dutch          | 0.1%         | 1.9 (2.2)         | 5.2 (6.4)                  |
| Capped count | German         | 50%          | **103.2 (112.0)** | **156.6 (189.5)**          |
| Capped count | German         | 10%          | **121.0 (130.6)** | **234.7 (262.0)**          |
| Capped count | German         | 1%           | 10.5 (11.5)       | 17.4 (19.6)                |
| Capped count | German         | 0.1%         | 1.8 (2.1)         | 4.4 (4.7)                  |
| Capped count | Dutch          | 50%          | **100.0 (112.7)** | **221.8 (244.1)**          |
| Capped count | Dutch          | 10%          | **117.6 (130.2)** | **237.0 (266.5)**          |
| Capped count | Dutch          | 1%           | 9.6 (10.6)        | 17.9 (20.6)                |
| Capped count | Dutch          | 0.1%         | 1.7 (2.2)         | 4.5 (4.8)                  |

**MariaDB 11.8**: one query met 9 of 16, one branch for each locale 8 of 16.

| Read         | First language | Filter keeps | One query         | One branch for each locale |
| ------------ | -------------- | ------------ | ----------------- | -------------------------- |
| First page   | German         | 50%          | **508.8 (521.0)** | **910.1 (922.7)**          |
| First page   | German         | 10%          | **103.0 (105.8)** | **186.8 (191.9)**          |
| First page   | German         | 1%           | 17.1 (20.3)       | 22.8 (35.8)                |
| First page   | German         | 0.1%         | 3.1 (3.5)         | 3.7 (5.9)                  |
| First page   | Dutch          | 50%          | **484.3 (492.0)** | **940.9 (961.5)**          |
| First page   | Dutch          | 10%          | **98.3 (101.0)**  | **193.3 (199.6)**          |
| First page   | Dutch          | 1%           | 17.7 (19.2)       | 30.9 (38.2)                |
| First page   | Dutch          | 0.1%         | 2.5 (3.4)         | 3.8 (6.1)                  |
| Capped count | German         | 50%          | **174.2 (176.8)** | **1208.7 (1258.1)**        |
| Capped count | German         | 10%          | **103.5 (106.4)** | **194.5 (204.3)**          |
| Capped count | German         | 1%           | 12.2 (13.0)       | 31.2 (35.8)                |
| Capped count | German         | 0.1%         | 1.9 (2.1)         | 5.3 (6.1)                  |
| Capped count | Dutch          | 50%          | **166.6 (174.8)** | **1199.3 (1218.7)**        |
| Capped count | Dutch          | 10%          | 99.3 (102.7)      | **201.1 (205.8)**          |
| Capped count | Dutch          | 1%           | 18.0 (19.5)       | 23.8 (36.9)                |
| Capped count | Dutch          | 0.1%         | 2.9 (3.2)         | 5.7 (6.9)                  |

A measurement stopped before 200 reads when the median was already sure to miss: after more than 100 reads over the limit, or after 30 seconds in which every read was over it. The numbers in bold come from 25 to 197 reads, the others from 200.

| Part of the mark                             | PostgreSQL 16 | MariaDB 11.8 |
| -------------------------------------------- | ------------- | ------------ |
| First page under 50 ms, one and the same way | not met       | not met      |
| Capped count under 100 ms, the same way      | not met       | not met      |
| Right answers                                | met           | met          |

- **What decides is how many documents the filter keeps.** With 1% or less, every median was under the limit on both databases, in both ways: 31.2 ms at most, and 38.2 ms at the 95th percentile. With 10% or 50%, most missed.
- **No mix of the two ways passes either.** Each way misses the count for a filter that keeps 50% on both databases, and the first page for one that keeps 10% with German first.
- **Some misses are close, most are not.** With one query, the counts for 50% on PostgreSQL took 100.0 and 103.2 ms, and those for 10% on MariaDB 99.3 and 103.5 ms, of which the first is under the limit. A repeat could turn these four round, but not the result. The slowest first page took 941 ms and the slowest count 1,209 ms, both on MariaDB.
- **Why, from the plans for a filter of 10%:** MariaDB finds all documents of the filter first, looks up their titles and sorts them all, to give back 50. PostgreSQL does the same for one query. For branches it walks along the index on the title and stops early, which is fast when many documents fit and slow when few do.

## What was not tested

- The fallback of the mark: filter and sort on the row of the requested locale only. It comes next, see below.
- Other indexes, hints to the database, or a table that holds the resolved row for each reader.
- Several readers at once, more than one workspace, and later pages than the first.

## What this means

By the mark, the design as it is does not hold, and its fallback applies: filter and sort use the row of the requested locale only, and the fallback to another locale is kept for display. That changes what a reader sees: a document without a row in the requested locale has no title to sort by, so the design must say where it stands in the list. It should be measured with the same data before anything rests on it, because the filter on the shared row and the layer rule stay, and they are part of the cost.

**Another way that would keep the full function, not measured:** a table with the row that a reader ends up with. A reader's stack is the layers they see and their languages in order. For each stack in use and each document, the table has one row: the title and locale found, and the fields to filter by. An index on workspace, stack, filter field, title and document then gives the first page in order without a sort, and the record rule is checked on the way. The price is paid when writing. Each change of a document, a locale or a layer updates one row for each stack that sees it, in the same transaction. With 200,000 documents, each stack adds about 200,000 rows, and a new stack must be filled before it can be read. Each sortable field needs its own index. The capped count may stay slow, because it still reads up to 10,000 documents that pass the rule, about 33,000 index entries when the rule holds for 30%. So this suits few, fixed stacks, and not languages that each reader orders freely.

## The fallback: how its mark is read, fixed before its run

> If it fails, filter and sort on the requested locale's row only, and keep fallback for display.

- **The same as before:** the 200,000 documents, indexes, servers and settings, the record rule, the eight cases for the page and the eight for the count, 200 reads after ten to warm up, and the limits: a median under 50 ms for the page and under 100 ms for the count. On one database, one and the same way must meet all sixteen.
- **The requested locale** is the first of the reader's languages: German in one order, Dutch in the other. The other two are only for display.
- **Which documents are in the list:** all that pass the filter on the shared field and the record rule, also those without a row in the requested locale. A deleted text counts as none, so the next language stands in (S-044.1). A document without a text in any of the reader's languages is not in the list and not counted (S-044.2). Checking this is part of the measured time.
- **The order:** first the documents with a text in the requested locale, by its title and then the ID. After them those without one, by ID.
- **Display:** a document of the page without a row in the requested locale shows the title of the first other language that has one. Finding these titles is part of the measured time.
- **Two ways to write the SQL:** the documents joined with their requested row, and two parts, those with such a row and those without, put together.
- **Correct first,** as before: 300 reads on 2,000 documents on each database, compared with a calculation in memory. With the layer rule left out, the comparison must fail. A wrong answer is a miss.
- **Beside the mark, for the design only:** the same sixteen cases with a list that leaves out the documents without a row in the requested locale. This decides nothing about the result.
- **What this reading decides for the design:** the mark does not say where documents without a requested row stand. They come last here, because leaving them out would leave nothing for the display fallback to do.

## How to repeat it

Create two tables: shared rows with the key (workspace, document, layer), and localized rows with the key (workspace, document, locale, layer). Give the first an index on workspace, filter field, team, document and layer, and the second one on workspace, locale, title, document and layer. Fill them as described above, collect the statistics, and measure each of the sixteen reads after ten reads to warm up, with other teams each time.
