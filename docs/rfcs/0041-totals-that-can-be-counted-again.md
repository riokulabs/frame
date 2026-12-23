# RFC 41: Totals that can be counted again

Status: accepted

Stories: S-016.1 to S-016.4. Its 5 seconds wait for a timed run.

Decisions used: DAT-11, DAT-13, DAT-47, BEH-03 (Agreed); DAT-19, DAT-26, TRU-07, UCS-03 (Recommended)

## Summary

An account has a balance, and its entries are never edited. Whoever saves an entry also saves a small row that says "40 more for this account", in the same transaction. Right after that, the framework adds such rows to the balance and removes them, again in one transaction. So each entry counts once, whatever is killed, and entries of one account do not wait for each other. At any moment, the balance and the rows that are left are together the sum of the entries. That is how a wrong balance is found.

## Example

`schema/account.json` gets a field, and `schema/entry.json` says what a correction is:

```json
{
  "id": "fld_ac_balance",
  "name": "balance",
  "type": "total",
  "collection": "entry",
  "field": "amount",
  "relation": "account"
}
```

```json
"mode": "append-only",
"corrects": { "relation": "corrects", "same": ["account"] }
```

Mia enters 40 by mistake and puts it right with -40, where `corrects` has the ID of the first. Then she enters 25. Shortly after, the account reads:

```json
{ "id": "…", "version": 7, "name": "Miller", "balance": { "value": "25.00", "until": "2026-12-23T10:00:01.250Z" } }
```

The first entry now has `"correctedBy": "<the ID of the second>"`. If Tom corrects it too, he gets `data.conflict`.

For somebody who may not read every entry, `balance` also has `"mayIncludeHidden": true`.

## Rules

### The description

1. A field of the type `total` has `collection`, `field` and `relation`, and may have `personal`. Without `personal`, it has that of the field that it adds up. No other setting exists for it.
2. `collection` is append-only and has the same owner as the collection of the total. `relation` is a relation of it to the collection of the total, without `many`. `field` is an `integer`, a `bigint`, a `decimal` or a `money` of it. Of a `decimal`, at most 30 digits stand before the point and at most 30 after it.
3. A `total` cannot stand in `indexes`, in `require` of a transition, or in a global collection.
4. A collection may have `corrects`, with `relation` and `same`. It is append-only then. `relation` is a relation of it to itself, not `required`, without `many`, and with `restrict`. `same` names 1 to 5 other relations of it, and among them the `relation` of each total that adds up this collection.
5. The relation in `corrects` is `unique`, also if the file does not say so.
6. What breaks one of the rules 1 to 4, also a name that is not there, gives `schema.invalid_value` at its key. In a collection with `corrects`, a field with the name `correctedBy` gives `schema.reserved_name`.

### Corrections

7. A correction that names itself gives `input.invalid`. If it names an entry that is not there, or that a bearer may not read, it is `data.not_found`. If one of the relations in `same` differs from that of the named entry, it is `input.invalid`, which names that relation. They are looked at in this order.
8. A second correction of one entry gives `data.conflict`, which names the relation. The key in the database decides, so that holds for two at once as well.
9. Each entry of such a collection has `correctedBy` when it is read: `null`, the ID of its correction, or `{ "unavailable": true }` if a bearer may not read the correction. Whoever may read the entry always sees it, also in code. `select` can name it. `where`, `sort`, groups and totals cannot.

### Who writes a total

10. No action has a `total` in its input. Whoever sends one gets `input.invalid`. In `writes` it gives `action.forbidden_write`, and a value for it in `ctx.data` gives `action.undeclared`.
11. Only rules 14 to 26 write it.

### Keeping it right

12. `sys_total_open` holds what was saved and is not added yet. When an entry comes into its table, `data` writes a row with its amount for each total that adds it up, in the same transaction. When it leaves its table, the row has the amount with the opposite sign. When `fill` (RFC 24 rule 45) gives it an amount, the row has this amount.
13. No row is written if the amount or the relation is empty, or if the account goes or comes back in the same action.
14. **Adding** does this for one account and one total, in one transaction:
    1. Lock the account, by rule 17 or 18.
    2. With a new statement, read at most 1,000 of its rows.
    3. Add their amounts to the total, exactly, and remove these rows by their keys.
    4. Raise `version` by 1.

    If the total is not ready, or there is no row, it changes nothing.

15. It leaves `edit_version` and `updated_at` as they are, and writes no history, no commit and no event. No hook runs. Whoever wants to hear of it hears of the entry.
16. `until` is a promise: what was saved before it is in the total. It never goes back. While nothing is entered, it stays where it is. The clock is that of the process, so two servers whose clocks differ by a second can be wrong by that second.
    - **Adding** reads the time when it begins, before the rows. If fewer than 1,000 rows came, none was left, and `until` rises to that time. If 1,000 came, there can be more, so `until` stays, and the next round follows at once.
    - **Counting** (rule 23) leaves rows. If there are any, `until` rises to the `at` of the oldest one. If there are none, it rises to the time at which counting began.
    - **Coming back** (rule 21) sets it to the time at which that began, because every entry is in the total then.
    - **A new account** has the time at which it was made.
17. After an action was saved, its process adds up each account for which it wrote rows. It does not wait for that with the answer. It has 2 at once at most. It passes over an account that somebody has locked (`SKIP LOCKED`), and leaves its rows for rule 18. Rows that arrive for an account in the meantime are added in the next round, all together.
18. Every 2 seconds, each process looks for rows that are older than 2 seconds, in the shared database and in each isolated one whose pool is open, and adds up their accounts. It asks for 1,000 accounts, goes through them in a random order, passes over each one that somebody has locked, and ends the round after 200 milliseconds. So what a killed process left is added by another one, and many processes that are late do not wait for each other.

    If an account has a row that is older than 3 seconds, it waits for the lock, for 1 second at most, beside the 200 milliseconds. On MariaDB each entry holds its account until its action is over (RFC 17 rule 17). So on a busy account there may be no moment without a lock, and passing over it alone would never add anything. While somebody waits for the lock, new entries wait behind them, so an entry waits 1 second at most for this. On PostgreSQL entries do not hold the account, and nobody waits.
19. If adding fails, the rows are still there, and rule 18 finds them. When the app stops, it begins no further one.
20. The design of jobs may call rule 14 from a job in place of rule 18 (BEH-03). The rows and rule 14 stay the same.

### Deleting and restoring

21. When an account is deleted, its rows go. When it comes back, its total is worked out from the entries that point to it then, in the same transaction. There are 500 at most, because more could not have been deleted with it. If the step of rule 24 has not given the column its default yet, the total stays not ready.
22. `removeValues` (RFC 25 rule 36) gives `input.invalid` for a field that a total adds up, for its relation, and for the relations of `corrects`, also if they are not `required`.

### Counting again

23. **Counting** does this for one account and one total, in one transaction: lock the account, then read the sum of its entries and the sum of its rows in **one** statement. The first minus the second is the total. It leaves the rows for rule 14. One statement sees both as they were at one moment, so an entry that is saved meanwhile is in both sums or in neither. It has 60 seconds.
24. A new total is not ready until all entries that were there are counted. A step of the migration does that: it gives the column its default, which is 0, and for `money` nothing, and then counts each account whose total is not ready. If it is stopped, it goes on with those.
25. The step runs while expanding if `collection` is new in the same migration. Otherwise an older release can still save entries without a row, so it runs at the end of contracting.
26. The command `totals check` goes through all accounts of all workspaces. For 100 at a time, one statement without a lock compares the total with the sum of the entries minus the sum of the rows. An account that differs is counted by rule 23. The command names it with its workspace, collection, ID and field, and the log gets `data.total_wrong` with the same. Neither has an amount. A total that is not ready is left out and named as such.
27. The design of work at fixed times (S-084) runs rule 26 each night. Until then, whoever runs the app calls the command.
28. A `total` that names another `collection`, `field` or `relation` than before gives `migration.unsupported_change`. The fix says to add a field with a new ID. When a total is removed, its rows go with its values.

### Reading

29. A total that is ready reads as `{ "value": …, "until": … }`. `value` is a text with as many digits after the point as the field has. For `money` it is a list with one amount for each currency, in the order of the currency. An amount of 0 stays in it once an entry had this currency. An account without entries has `"0"`, `"0.00"` or `[]`, and `until` is when it was made.
30. A total that is not ready reads as `{ "ready": false }`.
31. If a bearer may not read `field` in every entry (`wholly` of RFC 22), a total that is ready also has `"mayIncludeHidden": true`. That is decided from the roles alone, so it says nothing about whether there is such an entry.
32. The right to read a total is that of a field. Without it, the answer has neither the value nor `until`. In `where` and `sort`, a total of numbers counts like a `decimal`, and as empty while it is not ready. A total of `money` cannot stand there: `input.invalid`.
33. A condition of a grant or a restriction that names a total gives `access.invalid_rule`. A total can be late, so it never decides whether something is allowed (S-016).
34. The warning `access.wide_total` comes for a role and a total if the role may read the total, and cannot read `field` in every entry, or a restriction on reading the entries exists. It names the role and the total. It comes with the other warnings of RFC 22, and also when such a role is saved in a workspace.

## Tables and types

Of a total of numbers, the table of its collection gets `<name>` and `<name>_until`. The first is `numeric(65,30)` on PostgreSQL and `decimal(65,30)` on MariaDB. For `money` it is the JSON type of RFC 17, such as `{ "EUR": "25.0000" }`. The first is empty while the total is not ready. A new record gets the default of the column, so before the step of rule 24 its total is not ready either. There is one new table:

```sql
CREATE TABLE "sys_total_open" (
  "workspace_id" uuid                      NOT NULL,
  "field"        varchar(190) COLLATE "C"  NOT NULL, -- owner and ID of the total
  "record"       uuid                      NOT NULL, -- the account
  "entry"        uuid                      NOT NULL,
  "version"      bigint                    NOT NULL, -- of the entry
  "at"           timestamptz(3)            NOT NULL,
  "amount"       numeric(65,30)            NOT NULL,
  "currency"     varchar(3)   COLLATE "C",
  PRIMARY KEY ("workspace_id", "field", "record", "entry", "version")
);
```

It has no foreign key, like the other tables of RFC 24. It is nearly empty most of the time.

```ts
// schema: a field of the type `total`, and Collection gets  corrects?: Corrects;
export interface TotalField {
  readonly type: "total";
  readonly collection: Ref;
  readonly field: Ref;
  readonly relation: Ref;
}
export interface Corrects {
  readonly relation: Ref;
  readonly same: readonly Ref[];
}

// contracts
export type TotalValue =
  | { readonly ready: false }
  | {
      readonly value: string | readonly { readonly amount: string; readonly currency: string }[];
      readonly until: string;
      readonly mayIncludeHidden?: true;
    };

// data
export interface TotalOf {
  readonly workspaceId: string;
  readonly field: string; // owner and ID of the total
  readonly record: string;
}
export function addUp(database: Database, what: TotalOf, now: string): Promise<"done" | "more" | "nothing">; // rule 14
export function countAgain(database: Database, what: TotalOf, now: string): Promise<void>; // rule 23
export function wrongTotals(database: Database, workspaceId: string, signal: AbortSignal): AsyncIterable<TotalOf>; // rule 26

// database: for rule 18, because it belongs to no single workspace (RFC 16 rule 36)
export function openTotals(database: Database, olderThan: string, after?: TotalOf): Promise<readonly TotalOf[]>; // 1,000 at most

// database: RecordWork gets, provided by `data`, as `fill` is (RFC 19 rule 31)
countTotal(task: { readonly workspaceId: string; readonly collection: Ref; readonly field: Ref; readonly ids: readonly string[] }): Promise<void>;
```

```
packages/core/schema/src/check/     totals.ts  corrects.ts
packages/core/data/src/totals/      totals.ts  add-up.ts  count-again.ts  open-rows.ts
packages/core/runtime/src/totals/   totals.ts      (rules 17 to 19)
packages/core/cli/src/commands/     totals-check.ts
```

## Errors

| Code                                           | When                | What the caller can do                           |
| ---------------------------------------------- | ------------------- | ------------------------------------------------ |
| `schema.invalid_value`, `schema.reserved_name` | Rule 6              | Correct the key, or choose another name          |
| `data.append_only`                             | RFC 24 rule 19      | Add a correction                                 |
| `data.conflict`                                | Rule 8              | Read the correction, and correct that one        |
| `data.not_found`                               | Rule 7              | Name an entry that is there                      |
| `input.invalid`                                | Rules 7, 10, 22, 32 | Correct the named field                          |
| `action.forbidden_write`, `action.undeclared`  | Rule 10             | Add an entry instead                             |
| `access.invalid_rule`                          | Rule 33             | Use another field                                |
| `access.wide_total`, a warning                 | Rule 34             | Take the total from the role, or let it read all |
| `migration.unsupported_change`                 | Rule 28             | Add a field with a new ID                        |
| `data.total_wrong`, in the log                 | Rule 26             | Find out who changed the database                |

## Security and tenancy

- **Another workspace:** each statement of rules 14, 21 and 23 is tied to one. Only `openTotals` sees several, and it gives IDs and no amount.
- **What a total tells:** whoever reads it often learns the amount and time of each hidden entry. S-016 accepts that, and rules 31 and 34 say so to the reader and to whoever makes the roles.
- **What `correctedBy` tells:** that a hidden correction exists. S-016.2 wants that.
- **`version`** rises when something was entered, also for a reader without the right to the total (S-016, "Limits").
- **A repeat:** an entry that is sent twice is one entry (RFC 24 rule 28), so it has one row. The key of the row would refuse a second one.
- **Two at once for one account:** the lock of rule 14 lets one after the other add. The second reads only after it has the lock, so it does not see the rows that the first removed.
- **Killed while adding:** the total and the removed rows are saved together or not at all.
- **Whoever edits the account** waits for one adding at most, and sends `expectedEditVersion`, which no entry changes.

## What we did not choose, and why

| Way                                                 | Cost                                                                                                                                                                                                          |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Adding in the transaction of the entry              | Never late, and no table more. But all entries of one account wait for each other for as long as the longest action runs, and so does whoever edits the account. S-016 was written for a total that follows   |
| One job for each entry, over the feed               | Our trial did that: every total was right, on both databases. But it is a row of the feed and a job for each entry, and the job of a killed worker waits until its 60 seconds are over. There are no jobs yet |
| A mark at the entry: counted or not                 | It changes records that are never changed, and needs an index that is nearly all "counted"                                                                                                                    |
| Totals over collections whose records can be edited | Possible with the same rows. No story asks for it, and RFC 27 adds up without storing. It can be added                                                                                                        |
| Stopping new entries while counting                 | An account with a million entries would be closed for seconds                                                                                                                                                 |
| Only showing a wrong total, and not correcting it   | S-016.3 wants it right after the nightly count                                                                                                                                                                |

## How to test it

| Rules     | Cases                                                                                                                                                                                                                                                                                                       |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 6    | Each wrong form, all in one run: a `string`, a collection that points elsewhere, one that is not append-only, a `same` without the relation of the total                                                                                                                                                    |
| 7 to 9    | Itself, one of another account, a hidden one, one of another account that is hidden: `data.not_found`. Two at once on both databases: one is saved. The correction is corrected. `correctedBy` for somebody who may not read the correction                                                                 |
| 10, 11    | A balance from a request, in `writes`, and from code                                                                                                                                                                                                                                                        |
| 12 to 16  | 40 and -15 give 25. An entry with an empty amount. `edit_version`, `updated_at` and the history stay. Decimals with 30 digits after the point, and three currencies                                                                                                                                         |
| 16        | 1,500 rows saved before adding begins, and the process ends after the first 1,000: `until` is not later than the oldest row that is left. Counting with rows left, and without. A new account, and one that came back                                                                                       |
| 17, 18    | On MariaDB, an action that holds an entry for 6 seconds, while two others save entries of the same account: both are saved within 1.5 seconds. 20 people who save entries of one account without a pause: no row gets older than 6 seconds, and 95 of 100 are added within 5                                |
| 17 to 20  | A process that is killed between saving and adding: another one adds. Two processes that add for one account at once. 1,500 rows of one account                                                                                                                                                             |
| 21, 22    | An account that was deleted before the step of rule 24 and restored after it: ready and right. An account with entries that are not added yet is deleted and restored: the right balance. An invoice takes some entries of an account along and brings them back. A name removed for good: the same balance |
| 23 to 28  | Counting while entries are saved, on both databases. A total added to old entries, stopped halfway. An older release that saves an entry between the two parts. A balance changed by hand is named and right again                                                                                          |
| 29 to 34  | No entries: `"0.00"` and `[]`. Not ready. A role with a condition on entries, and one with a restriction: the same answer with and without hidden entries. Each place of rules 32 and 33                                                                                                                    |
| Exit test | 50 processes, some killed, 1,000 accounts: each total equals a new sum. Reading an account with a million entries reads none of them                                                                                                                                                                        |

**Tried so far,** on PostgreSQL 16.16 and MariaDB 11.8.10 with 2 processors each: 12 programs that save entries for 1,000 accounts and add them up, 2 that count again and 1 that compares, all killed again and again.

- **Right:** 40,000 entries on PostgreSQL with 200 kills, and on MariaDB with 241 (that run was before rule 18 changed). At the end every total was the sum of its entries, no row was left, and rule 26 had never named a right total as wrong, in 332 and 339 looks. A balance that was changed by hand was found and put right.
- **Late:** with rule 18 as it stands, a total followed after 0.5 seconds in 95 of 100 cases on PostgreSQL, and after 0.7 at most (500 entries a second). On MariaDB, with 15,000 entries, it was 0.2 and 0.4.
- **What rule 18 was before:** each process added up every account that was late. On PostgreSQL, 40,000 entries were then up to 11 seconds late: once a total was 2 seconds behind, all processes waited for the same accounts. With 15,000 entries it was 8 seconds, without rule 18 it was 0.6, and with rule 18 as it is now 1.0.
- **The trial can fail:** adding in two transactions gave wrong totals on both databases. Counting with two statements gave wrong ones on PostgreSQL. On MariaDB that fault was not noticed in a run of 2,000 entries.

**A busy account,** on MariaDB 11.8.10: 20 people save entries of one account for 12 seconds without a pause, and each action takes 50 ms. In one run each:

| How adding locks the account              | The oldest row     | 95 of 100 entries | The slowest entry |
| ----------------------------------------- | ------------------ | ----------------- | ----------------- |
| It always waits                           | 0.1 s              | 111 ms            | 121 ms            |
| It always passes over                     | 11.9 s, to the end | 64 ms             | 80 ms             |
| It passes over, and after 3 seconds waits | 3.0 s              | 69 ms             | 119 ms            |

In another trial, an action held an entry for 6 seconds. With always waiting, two other entries took 2.6 seconds, and with passing over 0.4.

**Not tried yet:** the 5 seconds of S-016 on a quiet computer, and how long rule 23 holds an account with a million entries. On MariaDB, a new entry of that account waits so long, for 3 seconds at most, and then hears `system.busy`. If it takes more than 1 second, the index of the relation gets the amount as its last column.

## Changes to other RFCs

- **RFC 13:** the type `total`, `corrects`, rules 1 to 6. **RFC 17:** the columns and the table.
- **RFC 14:** rules 22 and 23 leave a `total` out, as they do a `number`.
- **RFC 18 and 19:** rules 24, 25 and 28.
- **RFC 22:** `access.wide_total`, and rule 33. **RFC 26:** `totals check`.
- **RFC 24:** rule 12 after its rule 32. **RFC 25:** rules 21 and 22.
- **RFC 27:** `correctedBy`, and how a total reads. **RFC 37:** both in the description.

## Changes

None yet.
