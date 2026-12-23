# Spike: do stored totals stay correct and fast?

Decision: UCS-03, DAT-26 Result: not run yet Date: 2026-12-22

## Question and pass mark

Q-UCS-6. Can maintained totals stay correct and fast?

> Append 1 million ledger entries over 1,000 accounts with 50 workers, killing workers at random. Pass: rebuilt and live balances are equal, and lag stays under 5 seconds at p95.

How the mark is read, fixed before the first run:

- **Databases:** PostgreSQL 16 and MariaDB 11.8. Both must pass.
- **50 workers:** 50 processes that append entries, each entry in its own transaction with its history and outbox rows, as fast as they can. Beside them run two relays and eight job workers. One process of any of the three kinds is killed hard about every half second, and replaced.
- **The design as it is written:** the total is not updated in the transaction of the entry (DAT-26). A relay makes one job for each entry. A worker holds a job for 60 seconds, so the jobs of a killed worker wait that long.
- **Equal:** after the last job, the balance and the number of entries of each of the 1,000 accounts equal a new sum over the entries. One account that differs is a miss. No entry is missing or there twice.
- **Lag:** from the time of the entry to the time when its amount is in the balance, for every one of the 1 million entries, including those that waited for a killed worker. The slowest is reported beside it.
