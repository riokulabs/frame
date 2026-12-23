# S-016: Entries that stay, and totals that can be counted again

Status: draft

**Waits for Q-UCS-6,** which has no result yet (totals stay right and at most 5 seconds late while programs are killed). If it fails,
DAT-26 is decided again. Only S-016.3 depends on it.

## Purpose

If somebody changed or deleted an entry, nobody can say why a customer owes 40 euros.

A collection can be **append-only** (UCS-03): records are added and never edited. A **correction** is a new record that names the one it
puts right. A **stored total** is a field of one record that adds up a field of many others. In the examples, `entry` is append-only and
belongs to an `account`, whose `balance` is its total.

Follows UCS-03, DAT-26, DAT-47, BEH-03, TRU-07, CON-16, S-020, S-022 and S-025.

## Stories

### S-016.1: Keep every entry as it was

As a member, I can read what was once entered, so that today's answer is last month's.

Acceptance criteria:

- Given an entry, when anybody asks to change, delete or merge it, then it fails with `data.append_only`. That holds also for an owner,
  a plugin, a system role, a job and an import
- Given an entry is imported a second time, when its content is the same, then nothing changes, and it counts as done. Otherwise, and
  always if I may not read all of that entry, the row fails with the same code, which tells only that the ID is taken
- Given I may not add entries, when I add one, then it fails with `access.denied`. A wrong amount gives `input.invalid`
- Given an account with entries whose relation says nothing about deleting, when I delete the account, then it fails with `data.in_use`.
  The answer names no entry and no number, whether I may see them or not
- Given that relation says `cascade`, when I delete the account, then its entries go to the trash with it. Restoring brings them back
  unchanged, with the same balance

### S-016.2: Put a mistake right in the open

As a member, I can correct an entry without hiding it, so that all see what was done.

Acceptance criteria:

- Given a wrong entry of 40, when I add a correction of -40 that names it, then both are there, and the first is unchanged
- Given a corrected entry, when I read either of the two, then I see the other, if I may read it. That the first was corrected I always
  see, as an exception to S-025: otherwise I would trust a wrong amount
- Given an entry gets two corrections, also at the same moment, when both are saved, then the second fails with `data.conflict`. The
  correction itself can be corrected
- Given a correction names itself or an entry of another account, when it is saved, then it fails with `input.invalid`. For an entry
  that I may not see, or that does not exist, it is `data.not_found`

### S-016.3: Trust the total

As a member, I can read a balance and prove it, so that I can answer a customer on the phone.

Acceptance criteria:

- Given entries of 40 and -15, when the total has caught up, then the balance is 25, and it says up to which moment it counts
- Given 1 million new entries over 1,000 accounts, when they are added by 50 programs, then 95 of 100 are in the balance after at most 5
  seconds
- Given the program that updates a total is killed or runs twice, when all work is done, then each entry counts once, and a new count
  from the entries gives the same
- Given an account with 1 million entries, when I read its balance, then no entry is read for it
- Given a balance was changed directly in the database, when the nightly count has run, then it is right again, and a report names the
  account
- Given anybody, also a plugin, writes the balance, when it is saved, then it fails with `input.invalid`
- Given a member who may read the account and not its balance, when they read, sort or filter by it, then they learn nothing about it,
  nor up to which moment it counts
- Given a role may read the balance, but not all entries, also because of a restriction, when the app is checked, then it gives the
  warning `access.wide_total`, with the role and the total
- Given all my roles together do not let me read every entry, when I read the balance, then it says that it can include entries that I
  may not see, also when there are none

### S-016.4: Forget a person and keep the sums

As a member, I can remove a person's name, so that their wish is met and the books still add up.

Acceptance criteria:

- Given entries with the name of a customer in a personal field, when an approved erasure runs, then the name is gone, the amounts,
  dates and corrections are unchanged, and a new count gives the same balance
- Given an erasure has run, when I look at the history, then I see when and by whom, and not the name

## Limits

- A balance can be up to 5 seconds late (Q-UCS-6), and more after a program was killed. So it never decides whether something is
  allowed, such as "not below zero" (UCS-02 does).
- A total includes every entry, also those that the reader may not see. Whoever reads it often learns the amount and time of each hidden
  one, unless they lose the right to the total.
- The version of an account can rise with its balance. So whoever may read the account can notice that something was entered.
- A total of money has one amount for each currency (S-017).
- With `cascade`, entries are gone for good once the trash is emptied.
- An erasure can miss a name in free text.

## Both databases

The same entries give the same balances, corrections and errors.

## Not included

- The erasure itself, with its approval.
- Totals by month, reports, taxes, and stopping or proving a change made directly in the database.

## Open questions

- The result of Q-UCS-6.
- UCS-03 does not say how often one entry can be corrected. Proposed: once.
