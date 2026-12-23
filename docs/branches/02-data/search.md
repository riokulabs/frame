# Search

Built-in search finds the same records on both databases, but does not promise the same ranking. The framework prepares the words itself, and each database only indexes them. This word format needs a prototype.

## Why not use each engine directly

PostgreSQL full text has language dictionaries. MariaDB works differently. Its [documentation](https://mariadb.com/docs/server/ha-and-performance/optimization-and-tuning/optimization-and-indexes/full-text-indexes/full-text-index-overview) says InnoDB by default leaves out words under three characters and common stopwords, and finds only committed rows. The page describes no stemming or language choice per index. Used directly, one query would give different results on each engine, which breaks our principle of equal behavior.

## How words are prepared

| Step    | Rule                                                                                                               |
| ------- | ------------------------------------------------------------------------------------------------------------------ |
| Extract | Take text from fields marked `searchable`. Rich text and blocks supply plain text in reading order, without markup |
| Fold    | The same folded copy that conditions use (DAT-21), then compatibility forms such as full-width letters are unified |
| Split   | Word boundaries for spaced scripts. Overlapping character pairs for Chinese, Japanese and Korean                   |
| Stem    | Off by default. A language profile can add it                                                                      |
| Tag     | Put a short workspace code in front of each word                                                                   |

The tag does three jobs. It makes short words long enough for MariaDB. It stops them matching a stopword. It also keeps each tenant's words in separate index entries, so a common word in one workspace does not slow another.

Prepared words live in a `search_document` table with one row per record, locale, variant and field group. PostgreSQL indexes it with the `simple` configuration and MariaDB with `FULLTEXT`. The profile version is stored. If it changes, a job rebuilds the rows.

## What a query can do

- All words must match. A phrase option checks order against the stored text for at most 1,000 candidates.
- The last word can match as a prefix once it has two characters.
- Filters use the shared condition language (DAT-11).
- Results sort by relevance or by an ordinary field.
- A query has at most 16 words and 256 characters.
- Typing mistakes, synonyms and facets need an external engine.

Relevance is comparable only within one response. Tests compare the set of matches across engines, never their scores.

## Permission filtering

Search must not reveal a record or field through a match, a count or a snippet.

1. The search table supplies candidate IDs.
2. The planner joins them to the records table with the caller's normal access conditions (AUT-02).
3. Snippets are built only from fields the caller can read.

Fields with their own read rule go into a separate group. The planner searches only groups the caller can read on every record. A field whose access depends on the record's values is therefore left out for that caller.

PostgreSQL row-level security needs care here. PostgreSQL [checks the policy before the user's conditions](https://www.postgresql.org/docs/current/ddl-rowsecurity.html), except for functions marked leakproof. We expect this to stop it using a text index. The planned layout keeps the policy on the records table only, with an explicit workspace condition on the search table. The prototype must confirm both points.

## Freshness

| Source                                | When it is searchable                   |
| ------------------------------------- | --------------------------------------- |
| Record text up to 64 KB               | In the same transaction as the write    |
| Longer text and text taken from files | After a job, normally within 5 seconds  |
| External engine                       | After a job, normally within 5 seconds  |
| Embeddings                            | After a job, normally within 60 seconds |

Jobs carry the record version and ignore older versions, so late delivery cannot restore old text. Every search response states whether indexing is behind and by how long. Code must not expect to find its own write by search before the transaction commits, because MariaDB will not show it.

## External engines

Every engine, including ours, provides the `core.search` capability: `upsert`, `remove`, `query` and `createIndex`. It returns only record IDs and scores. The framework then loads the records through the normal access plan and drops anything not allowed.

Dropping results leaves gaps, so the adapter asks for more, up to three rounds and 1,000 candidates. After that the response is marked `incomplete` (AUT-16). Totals and facets are labeled estimates. They are returned only when the whole access condition could be sent to the engine, because otherwise they would count hidden records.

A rebuild fills a new index while both receive changes, then switches. If the engine is down, search returns a retryable error.

## Vector and semantic search

This is an optional capability, `search.vector`. Both engines can do it at our minimum versions, with different limits. AI plugins create the embeddings (AIN-11).

| Topic        | PostgreSQL with pgvector                                                                             | MariaDB                                                                                                                  |
| ------------ | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Availability | Extension that must be installed                                                                     | [Built in, long-term support from 11.8](https://mariadb.com/docs/server/reference/sql-structure/vectors/vector-overview) |
| Indexed size | [Up to 2,000 dimensions, or 4,000 at half precision](https://github.com/pgvector/pgvector)           | To be confirmed                                                                                                          |
| Filters      | [Applied after the index scan. Iterative scans can fetch more](https://github.com/pgvector/pgvector) | To be tested (Q-DAT-19)                                                                                                  |

Where filters are applied late, a shared index can return too few results for a small tenant. The portable rule is:

- Up to 20,000 vectors in a workspace, compare all of them after filtering by workspace. This is exact.
- Above that, use an approximate index, fetch extra candidates and report `incomplete` when short. PostgreSQL can split large tenants into partitions.
- Use cosine distance and at most 2,000 dimensions.
- Keep one table per embedding model. MariaDB allows [one vector index per table](https://mariadb.com/docs/server/reference/sql-structure/vectors/create-table-with-vectors), and vectors from different models are never compared.

Combined search runs word and vector queries separately and merges them by rank (reciprocal rank fusion). Scores are never added, since their scales differ. Embedding text is sent to a model only for collections that opt in.

## Depends on

- DAT-01: both engines must find the same matches.
- DAT-10, DAT-12: supply text from nested content, locales and variants.
- DAT-11, DAT-21: filters and folded text.
- AUT-02, AUT-16: access conditions on every result.
- BEH-02, BEH-03: indexing jobs.
- TEN-02: workspace scoping.

## Affects

- OPS: rebuild after a profile change. Search tables are derived, so backup may skip them.
- AIN-01, AIN-11: agents use the same search action and see `incomplete` and lag.
- TEN: row-level security policy on index tables.
- SHR-01: query and embedding budgets.
- EVO: a new language profile is a data migration.
