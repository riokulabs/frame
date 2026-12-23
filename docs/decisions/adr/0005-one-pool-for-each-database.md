# ADR 0005: Each database has a pool of its own, on both engines

Status: accepted, 2026-12-23

Register ID: TEN-13 (changed, stays Recommended)

Replaces: the earlier text of TEN-13, "Pool per database on PostgreSQL, per server on MariaDB"

## What made us decide

An isolated workspace has a database of its own. On PostgreSQL a connection belongs to one database, so each needs a pool. On MariaDB one connection reaches every database of its server, and TEN-13 wanted to use that for fewer connections.

The [trial of this](../../risks/tests-to-run.md) (Q-TEN-6) has shown two things. With the full name of the database in every statement, 183,000 requests over MariaDB brought nothing from another customer. And that name is the only thing that keeps customers apart: with 1 name in 100 left out, there were 540 false rows in 20 seconds. The part of the trial that measures the speed was never finished, and isolated workspaces on MariaDB waited for it.

## Options

| Option                                    | What it costs                                                                                                                       |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| One pool for each MariaDB server          | Every statement needs the full name, and one mistake reaches another customer. Two ways to build and test. A trial that is not done |
| **One pool for each database, on both**   | More connections on MariaDB: up to 50 for each process beside the shared ones. With many busy databases, calls wait for one         |
| A pool for each server, with `USE` before | The trial found that the current database stays with the connection for the next request, also with a reset                         |

## Decision

Each database has its own pool, on PostgreSQL and on MariaDB. Pools open when they are needed, close after 60 seconds without use, and have a common limit (RFC 35 rules 25 and 26). A statement names no database.

## What this affects

- **OPS-12** (waking and scaling workers): still holds. It has to count connections on MariaDB as it does on PostgreSQL.
- **TEN-02, TEN-08, DAT-01:** still hold. Both engines now do the same.
- **S-028:** isolated workspaces on MariaDB no longer wait for Q-TEN-6.
- **RFC 16 rule 12:** `database` puts no name of a database in front of a table.
- The risk "Isolated databases exhaust connections" stays. Its answer on MariaDB is now the common limit.

## What would change our mind

An app on MariaDB with so many isolated workspaces in use at once that calls wait for a connection. Then Q-TEN-6 is finished first. The change stays inside `database`.
