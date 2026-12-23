# Spike: does a table with the row that each reader ends up with make layered reading fast?

Decision: DAT-22 Result: not run yet Date: 2026-12-23

## Question and pass mark

Reading the layered tables directly missed the mark of Q-DAT-3. This tests another way to meet the same mark, with the full promise of S-044.2 kept: a list is filtered and sorted by the title that the reader gets, also when it is in another language.

> Does layered reading stay fast with separate shared and localized tables plus locale fallback?

> 200,000 documents, 5 locales, 3 layers, whole-row fallback across 3 locales. Filter on a shared field and sort on a localized one, with one record rule. Pass: median first page under 50 ms and capped count under 100 ms on PostgreSQL 16 and MariaDB 11.8.

How the mark is read, fixed before the first run:

- **The reads are the same as in the first test:** the same data, servers and settings, and the same sixteen cases: the first page of 50 and the count up to 10,000, with German or Dutch as the first language, for a filter that keeps 50%, 10%, 1% or 0.1%. The reader sees all three layers and the documents of three of ten teams. 200 reads after ten to warm up, one reader at a time. On one database, one and the same way must meet all sixteen medians.
- **What a reader gets** follows S-044: the first of their languages that has a text. A deleted text counts as none. A document without a text in any of their languages is not in the list and not counted. The first test read the rule for deleted texts in another way.

## The two forms

A **stack** is an order of languages together with the layers that a reader sees. The table has one row for a document and a stack: the language and title found, the filter field, the team, and which shared row won. The five languages have an order of three each.

| Form   | Rows                                                                    | How drafts are read                                                                                    |
| ------ | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Public | For each order, what is public                                          | Documents that have a draft or a release are resolved from the layered tables when read, and merged in |
| Full   | For each order and three views: public, with drafts, with a release too | From the row of the stack                                                                              |

**Only the public form can pass.** The full form has no upper limit: a layer rule such as "only my own drafts" makes a stack for each person, and each release makes one too. It is measured for comparison.

**How many documents have a draft or a release** decides how much the public form must resolve when it reads. All sixteen cases run twice: with about 1% of the documents, and with the data of the first test, where it is about 13%.

- 1% has to pass.
- If only 13% misses, the result is "passes up to 1%", with the numbers of both.

Two sets of indexes are measured: one index for filtering and one for sorting, and then a third one for both together. Each is a way of its own: one and the same way must meet all sixteen medians on a database.

**Beside the mark:** the public form with the team read from the shared row that won, instead of from the table. This shows what a record rule costs when it is about a field that the table does not hold.

**One setting of PostgreSQL** can change how it reads: `random_page_cost`, which says how expensive it is to read a page out of order. The first test ran with the default, 4. The mark is decided with 4 here too, and for the fallback of the first report, so that the results can be compared. As extra information, the same reads run once more with 1.1, which is usual for fast disks: both sets of indexes of the public form, the fallback, and the two ways of the first test. These numbers do not change a result, neither here nor in the first test. On MariaDB the settings are those of the first test.

## Correct first

On 2,000 documents, on each database:

- 300 different reads in each form give the same records, order, language and count as a calculation in memory. Many of them ask for the second, third or fourth page, so that the order is also right where the live documents are merged in.
- After 1,000 saves by eight people at once on 60 documents, no row of the table differs from a fresh calculation. The saves are texts, deleted texts, shared fields and publishing.
- Three faults must be noticed: the layer rule left out when the rows are made, documents with drafts not left out of the public rows, and saves without the lock on the document.

A wrong answer is a miss, however fast.

## What it costs, and what is too much

Fixed before the run, for the public form. More than this is too much, and then the way misses, however fast it reads:

| What                                                                                                       | At most                                                                 |
| ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Rows                                                                                                       | 1 for each document and order of languages, so 5 for each document here |
| Space of the table with its indexes                                                                        | 2 times the two layered tables with theirs                              |
| Saving one text as a draft, one person at a time                                                           | median 20 ms, 95th percentile 50 ms                                     |
| Publishing one record, one person at a time                                                                | median 20 ms, 95th percentile 50 ms                                     |
| Publishing a set of 200 in one transaction                                                                 | median 2 s, of 10 sets                                                  |
| Another order for one language: its rows are ready                                                         | after 5 minutes                                                         |
| Saving and publishing while those rows are filled                                                          | 95th percentile 100 ms                                                  |
| Rows that differ from a fresh calculation, after all of this and after 1,000 saves by eight people at once | none                                                                    |

Until the rows of a new order are ready, lists in that language are read from the layered tables: right, but as slow as in the first test. So the new order counts from the next request on, as S-044.1 asks.

Each is measured for both forms with all three indexes, which costs the most, beside the same work without the table. The space is reported for two and for three indexes. The table is brought up to date in the transaction that saves. History, events and the checks of the framework are not part of it.

## Rights

- **Record rules** test the row that was found, in both forms. If the rule is about a field that the table lacks, the shared row that won is looked up.
- **Rights to a draft, a release or a language** decide which texts count at all. In the full form, each different set of rights that is in use needs its own stack. In the public form, rights to drafts and releases need no rows, because those documents are resolved when read. A right to read only some public languages still needs its own order of languages.
- The test has one set of rights for each view. More of them cost more rows by the same factor; that is calculated and not measured.

## What will not be tested

The time of later pages than the first, several readers at once, more than one workspace, other fields to filter or sort by, a cluster, and publishing a set in steps as DAT-23 describes.
