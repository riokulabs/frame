# Queries and conditions

All reads use one typed query document, checked for cost before it runs. Conditions give the same answer in PostgreSQL, MariaDB and memory. This page refines the shared condition language (DAT-11).

[S-050](../../specs/S-050-find-records.md) decides the results, limits and errors, and [S-025](../../specs/S-025-one-rule-for-every-way-to-a-record.md) what a caller may see. This page adds the format and the reasons.

## Query format

```
{
  "from": "ticket",
  "where": { "and": [
    { "field": "status", "op": "in", "value": ["open", "pending"] },
    { "rel": "tags", "some": { "field": "name", "op": "eq", "value": "vip" } }
  ]},
  "select": ["subject", "status"],
  "include": { "assignee": { "select": ["name"] },
               "comments": { "limit": 5, "sort": ["-createdAt"] } },
  "sort": ["-updatedAt"],
  "limit": 25,
  "after": "<cursor>",
  "count": "capped",
  "strong": false
}
```

People write field names. Stored conditions keep field IDs, so renames are safe (DAT-05). Edges may offer a shorter spelling, but it must parse to this document (DAT-20).

## Paging and counts

Paging uses cursors. The sort always ends with the record ID, so order is total. A cursor is encrypted and works only for its own query, person and workspace ([RFC 27](../../rfcs/0027-finding-records.md)). It does not run out. It is not a snapshot: a record edited while someone pages can appear twice or not at all.

Offset paging is allowed up to 10,000 rows for page-number screens.

The SQL form matters. In early tests only one form was fast on both engines: `title >= x AND (title > x OR (title = x AND id > y))`. The compiler therefore emits that one.

| Count            | Result                                      |
| ---------------- | ------------------------------------------- |
| `none` (default) | Only whether another page exists            |
| capped           | Exact up to 10,000, then "more than 10,000" |
| exact            | Full count, with a higher cost              |

## Including relations

Each included relation is one more query for the whole page, never one per record. To-many relations have a limit per parent, applied with a window function. All queries of one read, including the access check, use the same connection. They share a snapshot when the collection uses layers or the caller asks for `strong`. A forbidden and a missing target both return `{ "unavailable": true }`. Fields the caller cannot see are named in a `restricted` list. `through` crosses a link collection and can filter on its fields.

## Aggregates

```
{ "from": "order", "groupBy": [{ "field": "paidAt", "by": "month", "zone": "Europe/Berlin" }, "amount.currency"],
  "totals": { "total": { "sum": "amount" }, "orders": { "count": "*" } } }
```

`count`, `countDistinct`, `sum`, `avg`, `min` and `max` are available, with up to three group fields and 1,000 groups. The framework calculates bucket limits and sends them to SQL as UTC times (DAT-39). Money must be grouped by currency, or the filter names one currency. A `float` has no sum or average, because the engines could differ. A field the caller cannot always read is rejected in filters, sorts and groups, because results would reveal its value.

## Cost limits

| Limit                                           | Default                         |
| ----------------------------------------------- | ------------------------------- |
| Page size                                       | 25, at most 200                 |
| Conditions and depth                            | 100 and 8, also in access rules |
| Values in `in`                                  | 1,000; 500 in access rules      |
| Relation hops in a condition                    | 2                               |
| Include depth                                   | 3                               |
| Estimated records returned, including relations | 10,000                          |
| Database time                                   | 5 seconds, 60 for jobs          |

The estimate multiplies limits before any SQL runs, so the answer is predictable. A refusal names the limit, the value and the part of the query. Refusing an unindexed filter or sort on very large collections is planned. A schema file cannot mark one yet. The limits catalog owns these numbers (SHR-02), and workspace budgets apply on top (SHR-01).

## Condition rules

| Case                                     | Rule (DAT-21)                                                                                  |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Null and missing                         | The same thing. An empty string is different                                                   |
| eq null                                  | True when there is no value                                                                    |
| ne "x"                                   | Exact opposite of `eq`, so true for null                                                       |
| `lt`, `gt`, `contains` with null         | False                                                                                          |
| not                                      | Always the exact opposite, except about a related record that the caller may not see (S-050.1) |
| in \[\]                                  | False                                                                                          |
| `none` and `every` on no related records | True                                                                                           |
| Null when sorting                        | Lowest: first ascending, last descending                                                       |

SQL has a third result, unknown. In both engines `NULL <> 'x'` is neither true nor false, while JavaScript says true. The compiler gives every test a definite answer: `IS DISTINCT FROM` on PostgreSQL and `NOT (a <=> b)` on MariaDB.

There is one evaluator. Access rules add one compile step (AUT-06): a comparison that a missing value could satisfy, also under `not`, requires the value to be present. A rule such as "team is not Blue" therefore never admits a record without a team. In an ordinary filter the same words do include it. The explain view shows the added test.

"Lowest" was chosen for speed. It is MariaDB's native order, and PostgreSQL supports it with a matching index. Forcing nulls last was far slower on MariaDB in early tests.

## Text

- `eq`, `in` and `startsWith` compare exact characters after NFC normalization. MariaDB's `utf8mb4_bin` treats `'a'` and `'a '` as equal, so `utf8mb4_nopad_bin` is used.
- `ieq`, `icontains` and default text sorting use a folded copy. The application lowercases the text, removes accents and stores the result with its rule version (DAT-41). Every engine compares the same bytes, so results match. Unique names use a second copy that keeps accents, so “resume” and “résumé” do not collide.
- Memory comparison uses code points. JavaScript's own `<` compares UTF-16 units, so it can order an emoji differently.
- Sorting by the rules of one language, such as Swedish, is planned as a choice for each field. The database would then sort it, so results may differ slightly between engines, and conditions could not use it.

`contains` cannot use a normal index. It is allowed only with another selective condition or through search.

## Time

`now` is fixed once per request or job run. Relative values such as "start of today" are turned into UTC times before SQL, using the zone named in the condition, or else the workspace's. A zone field of the record is planned to come between the two. The database clock and session zone are never used. A `date` can be compared with a `datetime` only by naming a zone. Periods have `overlaps` and `contains`; periods that only touch do not overlap.

## Memory or SQL

A condition declares which fields and relations it needs. If they are all loaded, it runs in memory. Otherwise the core runs it in SQL for that record ID. A plugin should expose a relation or stored field. If it adds an operator, it must supply both SQL forms and a memory form that pass the same tests. Secret and encrypted fields cannot be used, except for equality through a lookup hash (TRU-04).

One generated test set runs every operator, type and null case in all three evaluators. A mismatch fails the build.

## Depends on

- DAT-04, DAT-05, DAT-11: the IR, stable IDs and one language.
- DAT-16, DAT-39, DAT-41: types, time and folded text.
- AUT-02: access rules are part of the plan.
- DAT-09: consistency levels.

## Affects

- AUT-06: adds the presence test for access rules.
- BEH-04, BEH-05: guards and automation use these null and text rules.
- CON-01, AIN-01: REST, SDK and MCP share the document.
- EXP-01: list screens show capped counts and cursor paging.
- SHR-01: receives the cost estimate.
