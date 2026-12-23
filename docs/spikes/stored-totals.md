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

### Changed before the first run

Written on 2026-12-23 at 13:34 UTC. Nothing had run yet. Question and mark stay as they are. RFC 24, RFC 34 and S-016 are newer than the plan above, so the experiment follows them:

- **Amounts and balances are decimals,** `decimal(18,2)`, and are added up exactly (S-016.3, RFC 34). They were whole numbers.
- **One entry writes what RFC 24 says,** in one transaction: the entry, its row in `sys_record`, one in `sys_commit`, one in `sys_change` with the names of the fields and no values (rule 40), and one in `sys_outbox`.
- **The balance stands on the account.** Changing it raises `version`, leaves `edit_version` and writes no history (S-016). A second column says up to which moment the balance counts.
- **An assumption of this test:** `sys_outbox` of RFC 24 has no column that says whether the relay has passed a row on. The test adds one. How the relay really remembers this is for the RFC on events to decide.
- **The driver for MariaDB** is `mariadb`, as in the framework, with `pipelining` off. The report names its version.
- **All programs run in one container** with processes of its own, because they are killed at random.
- **The two halves of the mark:**
  - Equal totals, with no entry lost or counted twice, do not depend on speed. They can be tested while the computer does other work.
  - The lag needs a quiet computer. Until it was measured on one, the result is "partly tested". A lag that is seen on a busy computer is reported and does not count, whether good or bad.
- **Deliberate fault:** the job adds to the balance in one transaction and is marked as done in another. With workers killed in between, at least one account has to differ.
