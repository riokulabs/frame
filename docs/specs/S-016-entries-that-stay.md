# S-016: Entries that stay, and totals that can be counted again

Status: accepted

Decisions used: DAT-11, DAT-47, BEH-03 (Agreed); DAT-19, DAT-26, TRU-07, UCS-03 (Recommended)

**Two criteria and one number wait for a test** (Q-UCS-6), marked "(waits)": are totals right and at most 5 seconds late while programs are killed? Nobody promises
them before. If it fails, DAT-26 decides anew how a total is kept. All the rest does not wait.

## Purpose

If somebody changed or deleted an entry, nobody can say why a customer owes 40 euros.

A collection can be **append-only** (UCS-03): records are added and never edited. A **correction** is a new record that names the one it
puts right. A **stored total** is a field of one record that adds up a field of many others. In the examples, `entry` is append-only and
belongs to an `account`, whose `balance` is its total.

S-049 says how records are saved, deleted and restored, S-050 how one asks for a total without storing it, and S-025 who may read what.

## Stories

### S-016.1: Keep every entry as it was

As a member, I can read what was once entered, so that today's answer is last month's.

Acceptance criteria:

- Given an entry, when anybody asks to change it, or to delete, restore or merge it by itself, then it fails with `data.append_only`. That holds
  also for an owner, a plugin, a system role, a job and an import
- Given I add an entry a second time with the ID that I gave it, when its content is the same and I may read it, then it counts as done, and
  nothing new is saved. Otherwise it fails with `data.conflict`, which tells only that the ID is taken (S-049.1)
- Given I may not add entries, when I add one, then it fails with `access.denied`. A wrong amount gives `input.invalid`
- Given an account with entries whose relation says nothing about deleting, when I delete the account, then it fails with `data.in_use`. The error names the collection `entry`, and neither an entry nor how many
- Given that relation says `cascade`, when I delete the account, then its entries go to the trash with it. Restoring the account brings them back unchanged, with the same balance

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

- Given `balance` says that it adds up `amount` of the entries of an account, when the files are merged, then it is there on each account. If it names
  a field that is no `integer`, `bigint`, `decimal` or `money`, or a collection that does not point to `account`, it fails with
  `schema.invalid_value`
- Given an account has entries already when the total is added, when it is shown for the first time, then it counts all of them. Until then the account
  says that its balance is not ready, and never 0
- Given an account without entries, when I read its balance, then it is 0, and for `money` there is no amount
- Given entries of 40 and -15, when the total has caught up, then the balance is 25, and it says up to which moment it counts
- (waits) Given 1 million new entries over 1,000 accounts, when they are added by 50 programs, then 95 of 100 are in the balance after at most 5
  seconds
- (waits) Given the program that updates a total is killed or runs twice, when all work is done, then each entry counts once, and a new count
  from the entries gives the same
- Given an account with 1 million entries, when I read its balance, then no entry is read for it
- Given a balance was changed directly in the database, when the nightly count has run, then it is right again, and a report names the
  account
- Given anybody sends a balance, then it fails with `input.invalid`. An action or plugin that says that it writes it fails with
  `action.forbidden_write` when the catalog is made (S-022)
- Given a member who may read the account and not its balance, when they read the account, then neither the balance nor its moment is there. Sorting or
  filtering by it fails with `access.field_not_readable` (S-025)
- Given a role may read the balance, but not all entries, also because of a restriction, when the app is checked, or such a role is saved in a workspace, then there is
  the warning `access.wide_total`, with the role and the total
- Given all my roles together do not let me read every entry, when I read the balance, then it says that it can include entries that I
  may not see, also when there are none

### S-016.4: Forget a person and keep the sums

As a member, I can remove a person's name, so that their wish is met and the books still add up.

Acceptance criteria:

- Given entries with the name of a customer in a personal field, when that name is removed for good (S-049.5), then it is gone from the entries and
  their history, although they are append-only. The amounts, dates and corrections are unchanged, and a new count gives the same balance
- Given `amount` or the account of an entry, when somebody asks to remove it for good, then it fails with `input.invalid`, as for
  every required field that is no text (S-049.5), and nothing is removed: the balance could no longer be counted. That holds also if the field is not required

## Limits

- (waits) 95 of 100 entries are in the balance after 5 seconds. After a program was killed it can take longer. So it never decides whether something is
  allowed, such as "not below zero" (UCS-02 does).
- A total includes every entry, also those that the reader may not see. Whoever reads it often learns the amount and time of each hidden
  one, unless they lose the right to the total.
- **The version of an account** rises with its balance, and what S-049 compares with `expectedEditVersion` does not. So whoever edits an account
  sends that one, and no entry stands in the way. Whoever may read the account can notice that something was entered.
- **The history of an account** has no entry for its balance: its entries are that history.
- **An account with more than 500 entries** cannot be deleted with them: that fails with `data.too_many_records` until large deletions run as jobs (S-049).
- A total of money has one amount for each currency (S-017).
- With `cascade`, entries are gone for good once the trash is emptied.
- Removing a name for good can miss it in free text.
- **An entry is corrected once.** The correction can be corrected in its turn, so the chain has an order and an end.
- **If several errors apply,** the order of S-049 holds.

## Both databases

The same entries give the same balances, corrections and errors.

## Not included

- Who asks for a removal for good and agrees to it.
- How a schema file says what a total adds up, and which relation names the corrected entry. It comes with the design, as an addition to S-020.
- Totals by month, reports, taxes, and stopping or proving a change made directly in the database.

## Open questions

None.
