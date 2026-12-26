# RFC 40: Giving out once

Status: accepted

Stories: S-015.1, S-015.2, S-015.3 and S-015.5. Holds (S-015.4) get a design of their own.

Decisions used: DAT-01, DAT-06, DAT-07, DAT-15, TEN-02 (Agreed); BEH-06, DAT-19, DAT-29 (Recommended); UCS-02 (Needs a test: the counting has passed on both databases and on a cluster, the speed is still open)

## Summary

A schema file says what a record takes: a tent for a period, some chairs out of a pool, or a seat. At the end of each action, `data` works out what the changed records take now. It raises a number at the tent, reads what is given out, and saves the booking or refuses it with `allocation.taken`. No code of an app or a plugin has to ask, and none can forget to.

## Example

`schema/booking.json`, with a customer, a tent and a period, gets one entry:

```json
"takes": [{ "id": "tak_bk_tent", "thing": "tent", "during": "period", "after": 120 }]
```

Ana books the tent `Lodge` until Sunday 10:00. It is cleaned for 120 minutes after that. Tom asks for it from 11:00:

```json
{ "ok": false, "code": "allocation.taken", "message": "It is taken.", "fields": ["tent", "period"] }
```

He hears nothing of Ana or of 12:00. From 12:00 on, he gets it. If a thousand people ask at once, one gets it.

Two other forms:

```json
"takes": [{ "id": "tak_ln_chair", "thing": "pool", "of": "size", "amount": "chairs", "during": "period" }]
"takes": [{ "id": "tak_tk_seat", "thing": "event", "value": "seat" }]
```

The first takes `chairs` out of the `size` that the pool has. The second takes one seat of an event. Without `during`, a thing is taken until the record is deleted or canceled.

## Rules

### The description

1. A collection may have `takes`, a list of 1 to 5 entries. An entry has `id`, which is `tak_` and otherwise as the IDs in S-020, and `thing`, and may have `during`, `after`, `of`, `amount` and `value`. Two entries of one owner with the same `id` give `schema.duplicate_id`.
2. `thing` names a relation of the collection, without `many`, whose target is one `workspace` collection. `core.member` cannot be a thing yet.
3. In a collection of a plugin, the target belongs to the same plugin. Otherwise a plugin could take the app's tents. The app may take a thing of a plugin.
4. `during` names a `required` field of the type `period`. `after` is a whole number of minutes from 1 to 525,600, and needs `during`.
5. `of` names a `required` field of the type `integer` in the collection of the thing. `amount` names a `required` field of the type `integer` in this collection, with a `min` of 1 or more, and needs `of`. With `of` and without `amount`, a record takes one.
6. `value` names a field of the type `string` or `enum`. It cannot stand beside `of`.
7. What breaks one of the rules 1 to 6, also a field that is not there, gives `schema.invalid_value` at its key.
8. The model has `takes` only where a file has it. So no other hash changes.

### What a record takes

9. A record takes nothing if it is deleted, if one of its `state` fields is in a state of the category `canceled`, or if a field that the entry names is empty.
10. Otherwise it takes the thing from the start of `during` to its end, and for the minutes of `after` beyond that. The start is included and the end is not. Without an end, or without `during`, it takes the thing without an end. Without `during` it has no start either.
11. These are counted together, and nothing else is:

    | Entry        | Counted together                                            | At most             |
    | ------------ | ----------------------------------------------------------- | ------------------- |
    | With `value` | The same thing, the same entry and the same value (rule 12) | 1                   |
    | With `of`    | The same thing and the same field in `of`                   | The number in there |
    | Neither      | The same thing                                              | 1                   |

    So a `booking` and a `repair` that both take the tent keep each other away.

12. Values of a `string` are the same if their folded forms are the same (rule 27). A `string` in `value` that begins or ends with white space, or whose folded form is empty, gives `input.invalid`. Those of an `enum` are compared as they are.
13. `sys_taken` has one row for each record and entry that takes something. Only `data` writes it. Nothing of it is in the history: it can be worked out from the records.

### Giving out

14. At the end of the action, right after the restrictions were tested for the last time (RFC 24 rule 8), `data` does this for all records that the action changed, and only then writes the history, the jobs and their count (RFC 43 rule 62). So what counts is how they stand at the end. An action can move two bookings into each other's place. A thing that was asked for stays locked for these last statements too, so no code of an app or a plugin runs there. The `follow` of `on` (RFC 43 rule 72) and the look at the IDs of jobs (RFC 43 rule 55) come before it. Of these last statements only the raise of the count waits for somebody: for another job of the same request, which has nothing left to do but to save. Everybody takes the things first and the count last, so no two wait for each other.
15. A record is looked at if it is new, deleted or restored, if a field that an entry names has another value, or if it went into or out of a state of the category `canceled`. So another change of a booking never fails because of what it takes. What a new one takes follows from what the action changed, with the last value of each field. Every other one is read.
    - **Which records these are, one place says:** the list of changes from which the history is made, with the fields that differ. Every way of saving puts its changes there, also a link that is emptied because its target was deleted, and a record that comes back.
    - **What a record takes at the end** is read from its row then, in one statement for each collection, because the list has only the fields that differ. **What it took before** are its rows in `sys_taken`.
16. A record **asks** for a thing if there is a moment at which it takes more than before the action of what is counted together (rule 11). Another seat of the same event was not taken before, so whoever changes `A12` to `A13` asks for it. So does a booking that takes one chair less and one table more of the same room. A record that is restored asks only for moments that are not over yet, by `ctx.now`, and so does one that was never gone and gets its link back because the thing is restored. Otherwise an old weekend would keep a customer from coming back, or a pool that was made smaller since. Every other record of the same action asks for its past too.
17. First, the old rows of all these records go. Then `data` raises `turn` by 1 in the row of `sys_record` of each thing that is asked for. One statement locks them all in the order of their IDs, and a second one raises them. For a single thing the second one is enough, because writing a row locks it. If a thing has no row there, the action fails with `data.not_found`. The database lets only one action at a time do that for a thing, until it is saved or undone.
18. Then, for each of these things, a new statement reads the rows that touch the periods asked for, and with `of` also the number at the thing. Entries with `value` are asked for by their values, and all others with `value IS NULL`, in a statement of their own: only so does each find its rows by the whole index. It needs no lock. What was read before rule 17 is never used.
19. The action fails with `allocation.taken` if there is a moment at which a record takes more than before in the sense of rule 16, and at which all that is counted together, its own part included, is more than rule 11 allows. The parts of several records of one action add up. Otherwise the new rows are written.
20. Moments count, not sums. With six chairs given out until Sunday 10:00 and four from then on, six of ten are given out at most. So four are left.
21. A number in `of` that was made smaller takes nothing back. As long as too much is given out at a moment, nothing more is given out there.
22. An action asks for at most 20 things, counted by records and entries. More gives `input.invalid`. Restoring has no such limit, only that of 500 records (RFC 24 rule 44).
    If the request itself did not name an action of the model, such as `booking.create`, but code saved the value or took the things, then what is `input.invalid` in this rule and in rule 12 is `action.failed` (RFC 23 rule 34): whoever asked sent nothing wrong.
23. All ways of saving lead through here: actions of the model, code, plugins, imports, jobs, deleting and restoring. Restoring a record whose thing is taken gives `allocation.taken`, and nothing comes back. **A job that hears `allocation.taken` has failed at once** (RFC 43 rule 33): with a tent that is taken, the next try hears the same. `data.conflict` (RFC 25 rule 26) stays for unique fields.

### What somebody hears

24. `allocation.taken` names in `fields` those fields of the entry that the caller's own input had, and nothing else. A restore has no such field. If the record that the caller asked for is itself one that cannot come back, `fields` has the fields of its entry, such as `tent` and `period`, and of several entries those of the first by its ID. **In every other case `fields` is empty:** for a tent whose bookings get their link back, and for a customer who took bookings along. It never says what is in the way, nor which of the others cannot come back, nor of which collection that is: somebody who may not read a `repair` or a `booking` would hear that there is one. It is the last error that can come from a change. So whoever may not book, or may not see the tent, has heard that before.
25. If the 5 seconds of RFC 23 rule 10 end while the action waits for rule 17, the answer is `system.busy`, and not `action.too_slow`. That holds from one try to the next, until the action has the things, and also if the database ends the wait. After 3 tries it is `system.busy` too.
26. Code cannot catch `allocation.taken`, because its own part is over by then. A dry run does all of this and is undone. Until then, others wait for it as for every action.

### The folded form

27. `fold` brings a text into the form NFC. Then it replaces each character by itself, with a fixed table made from Unicode 17. A letter that has a capital and a small form, which means that one of the two differs from it, becomes the small one and loses each sign from U+0300 to U+036F that is part of it. `ς` becomes `σ`. Such a sign that stands alone goes. Nothing else changes, so `ß`, `ø` and `ł` stay letters of their own, and `≠` does not become `=`. At the end, the text is brought into NFC once more: when a sign goes, the parts of a Korean syllable can come together. So folding twice gives the same as folding once.
28. The table is a file in the package, with the number 1. A newer Node.js changes nothing in it.

### Records that are there already

29. A new entry is a change in the migration. So is one that goes. An entry whose `thing`, `during`, `of`, `amount` or `value` names another field than before gives `migration.unsupported_change`: it needs a new `id`. An `id` that an entry had before which is gone, or that stands in another collection now, gives `migration.name_in_use`: the rows have only the `id`, so contracting would remove those of the new entry with those of the old one. Another `after` counts for what is given out from then on. A field in `value` or `during` takes no fill value (`migration.invalid_fill`): all records without one would get the same.

    Whenever it can change for a record that is there whether it is canceled, that is a change in the migration too, and each entry of this collection is treated like a new one by rules 30 and 31. So it is when a state moves into the category `canceled` or out of it, and when a `state` field goes or comes, if that makes a difference to it. A plugin cannot add such a field to a collection of somebody else. Otherwise the bookings in this state would take something and have no row, or have a row and take nothing.
30. For a new entry, `expand` counts before its first step. If the records take more than there is at a moment that is not over yet, it gives `migration.given_out_twice` with the number of records that are part of it, and changes nothing. It names none, and a record counts once. Then it writes the rows, in steps of at most 1,000 records. White space around a value that is there already is passed over, here and whenever the row is worked out again. A text of nothing else is no value.
    - Entries that count already and take the same things are counted together with the new one, all of them from the records. But a moment is a fault only if a record of a new entry is part of it: if a pool was made smaller long ago, that stops no migration (rule 21).
    - It counts as if no entry had `after`, because nobody promised that time when the records were made. The rows have it.
    - A record without a value counts with the fill value that this migration will write into it, also if the field has no column yet. The rows are written after the filling.

    A step that ends because somebody else was first is tried again after a pause, as each step of RFC 19. It can be done twice.

    How many rows one statement writes is held to both limits of a server, the length of the text and the number of values, here and in rule 19.

    Each step is one transaction. It first locks its records, in the order of their IDs, and those that are gone in `sys_record`, so that nobody restores one in between. Only then new statements read the records and their rows. Where the row is another one than it should be, the step raises `turn` of the thing that the record takes, as in rule 17, and writes the row, or removes it where a record takes nothing or is gone. So nobody moves a booking in between, and an action that gives out the same thing at that moment is either saved already, or sees the row. The record itself does not change: no version, no history, no event.
31. As long as a process of the older release runs, its bookings make no rows, so the promise does not hold yet. A tent that such a process gives back can also count as taken for a while. `contract` runs only when there is none left (RFC 19 rule 43). It works out all rows of the entry anew, in the steps of rule 30, also those whose record is gone, and counts after the last one, again without what is over and without `after`. From then on, every action sees every row. If something was given out twice in between, it gives `migration.given_out_twice`, and the entry is not contracted. Whoever needs the promise from the first minute stops the older release before the new one starts.
32. The rows of an entry that is gone are removed while contracting. A whole collection with `takes` cannot be removed yet (`migration.unsupported_change`).
33. While the plugin of a collection is disabled, the rows of its entries stay as they are. Nobody can ask for its things meanwhile, because they belong to the same plugin (rule 3). When it comes back (RFC 18 rule 17), each entry of the collection is treated like a new one by rules 30 and 31, so it does not matter what was deleted in between.

## Tables and types

`sys_record` (RFC 24) gets one column, and there is one new table. On PostgreSQL:

```sql
"turn" bigint NOT NULL DEFAULT 0 -- in "sys_record": rule 17

CREATE TABLE "sys_taken" (
  "workspace_id" uuid                      NOT NULL,
  "record"       uuid                      NOT NULL,
  "entry"        varchar(190) COLLATE "C"  NOT NULL, -- owner and ID
  "thing"        uuid                      NOT NULL,
  "counts_with"  varchar(190) COLLATE "C"  NOT NULL, -- 'thing', or owner and ID of the field in "of", or of the entry with "value"
  "value"        varchar(512) COLLATE "C",           -- the folded form, or the option
  "amount"       bigint                    NOT NULL,
  "starts_at"    timestamptz(3),                     -- empty: it has no start
  "ends_at"      timestamptz(3),                     -- with "after". Empty: it has no end
  PRIMARY KEY ("workspace_id", "record", "entry")
);
CREATE INDEX ON "sys_taken" ("workspace_id", "thing", "counts_with", "value" NULLS FIRST, "ends_at" NULLS FIRST);
```

It has no foreign key, like the other tables of RFC 24. An end that `after` moves beyond the last moment that a `datetime` can have is empty.

```ts
// schema: Collection gets  takes?: readonly Take[];
export interface Take {
  readonly id: string;
  readonly thing: Ref;
  readonly during?: Ref;
  readonly after?: number;
  readonly of?: Ref; // a field of the thing
  readonly amount?: Ref;
  readonly value?: Ref;
}

// conditions
export const foldNumber = 1;
export function fold(text: string): string;

// database: RecordWork gets, both provided by `data`, as `fill` is (RFC 19 rule 31)
takeAnew(task: { readonly workspaceId: string; readonly collection: Ref; readonly entry: string; readonly ids: readonly string[] }, model: Model): Promise<void>;
givenOutTwice(task: { // `model` is that of the migration that runs, as for `fill`
  readonly workspaceId: string;
  readonly entries: readonly { readonly collection: Ref; readonly entry: string }[]; // the new ones. The others are in the model
  readonly fills?: readonly { readonly collection: Ref; readonly field: Ref; readonly value: Json }[];
  readonly tables: readonly Table[]; // those that are there at this moment
}, model: Model): Promise<number>;
```

```
packages/core/schema/src/check/        takes.ts
packages/core/conditions/src/fold/     fold.ts  fold-1.generated.ts  make-fold-table.ts
packages/core/data/src/give-out/       give-out.ts  taken-by.ts  taken-rows.ts  most-at-once.ts  take-anew.ts  given-out-twice.ts
```

`taken-by` works out what a record takes, and `most-at-once` the highest number in a period. Neither asks the database.

## Errors

| Code                                          | When            | What the caller can do                             |
| --------------------------------------------- | --------------- | -------------------------------------------------- |
| `allocation.taken`                            | Rules 19, 23    | Ask for another thing, period, number or value     |
| `system.busy`                                 | Rule 25         | Send the same request again                        |
| `input.invalid`                               | Rules 5, 12, 22 | Correct the field, or ask for fewer things at once |
| `schema.invalid_value`, `schema.duplicate_id` | Rules 1 to 7    | Correct the entry                                  |
| `migration.unsupported_change`                | Rule 29         | Give the entry a new `id`                          |
| `migration.name_in_use`                       | Rule 29         | Give the entry a new `id`                          |
| `migration.given_out_twice`                   | Rules 30, 31    | Move or cancel bookings, then run it again         |

## Security and tenancy

- **Another workspace:** every key begins with the workspace, and a thing is a record of the same one. A thing that all workspaces share is refused, because "taken" would tell one of another.
- **Who can hold others up:** whoever may book can take a tent without an end, and a dry run holds it for up to 5 seconds. Only rights and the limits of requests stand against that.
- **What "taken" tells:** that it is taken at some moment of the period asked for. Whoever may book can find out by asking often how many are left and until when, but not who has them (S-015).
- **A repeat** with the same key gets the first answer (RFC 23). Without a key, the second request finds the tent taken by the first.
- **Killed right after "yes":** booking and row are saved in one transaction, so both are there or neither.
- **On a cluster,** all changes go to one server (DAT-15). While another server takes over, both may take changes for a moment. `turn` is written and not only locked, because a cluster notices two changes of one row and undoes one, but knows nothing of locks on another server.

## What we did not choose, and why

| Way                                                  | Cost                                                                                                                                                                                            |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A constraint against overlaps in the database        | Only PostgreSQL has one, and none counts chairs                                                                                                                                                 |
| Locking the tent itself                              | Whoever edits the tent waits for each booking, and a lock does not reach another server of a cluster                                                                                            |
| A table of its own for `turn`                        | The first booking of a tent finds no row to wait for. Each record has one in `sys_record` from the start                                                                                        |
| Reading the bookings themselves, without `sys_taken` | One table less. But a booking and a repair stand in two tables, no index knows `after` or the folded seat, and holds need a place too                                                           |
| Giving out at once, when the code saves              | Code could catch it and take another tent. But two bookings could not change places, things would stay locked for as long as the code runs, and two actions could lock them in different orders |
| Looking first without rule 17, and refusing at once  | Fewer wait for a tent that is taken already. It costs one more statement for everybody else. It can be added if the timed trial asks for it                                                     |

## How to test it

| Rules     | Cases                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 8    | Each wrong form, all in one run. A plugin that names a thing of the app. A model without `takes` keeps its hash                                                                                                                                                                                                                                                                                                                                                 |
| 9 to 13   | Until Sunday 10:00: free from 10:00 and not from 09:59; with `after` 120 not from 11:59 and free from 12:00. Without an end. `A12`, `a12` and `Á12` are one seat; ` A12` is refused                                                                                                                                                                                                                                                                             |
| 14 to 16  | Two bookings change places. The subject of a booking in a pool that is too full can be changed. Two tents of which one is taken: neither. Canceled, deleted, moved in vain: the old period is kept. `A12` becomes `A13`, which somebody has: refused. One chair less and one table more, and the tables are all taken: refused                                                                                                                                  |
| 17 to 21  | On both databases: 200 at once for one tent, and for a pool with one to three each. Six and four of ten: five are refused, four are given. A pool made smaller: a shorter period is allowed                                                                                                                                                                                                                                                                     |
| 22, 23    | 20 and 21. Restoring, a transition out of `canceled`, a plugin and an import, each with a tent that is taken. A tent that is deleted, whose bookings lose their link and get it back with it. The same with a pool whose `size` was made smaller than what was given out last weekend: it comes back, and it does not if that is next weekend. A job with `writes`: failed after one try                                                                        |
| 24 to 26  | A hidden tent and one of another workspace: `data.not_found`, taken or free. No right to book: `access.denied`, taken or free. Nothing in the answer about others. A booking that is restored while a `repair` has the tent: `tent` and `period`, and not `repair`. A tent that is restored after one of its two bookings moved to the time of the other, and a customer with a booking that is in the way: `fields` is empty. Waiting for a tent for 5 seconds |
| 27, 28    | Each character of the table once, by hand for `ß`, `ς`, `É` and a sign that stands alone                                                                                                                                                                                                                                                                                                                                                                        |
| 29 to 32  | Two bookings that overlap: nothing is changed, and the number is 2. A booking of the older release between expanding and contracting, and an action that books the same tent and is not saved yet when `contract` comes to it: the number is 2. A booking that moves to another tent at that moment. `no_show` goes from `canceled` to `done`, and back. An entry that goes                                                                                     |
| Exit test | 1,000 at once, a killed server, both databases, a cluster of three, shared and isolated workspaces. No booking twice, no "yes" lost                                                                                                                                                                                                                                                                                                                             |

**Tried so far.** An earlier trial read with a lock: 1,000 clients at once, killed servers, PostgreSQL 16, MariaDB 11.8 and a cluster of three. Nothing was given out twice, and no booking was lost that somebody had heard "yes" to. Rule 18 reads without a lock. That was tried for this design with 200 clients on 30 connections, for 45 seconds on each database: 3,367 and 6,960 bookings, never too much, none missing, and none of 2,360 and 6,613 refusals was wrong. Without rule 17, the same trial gave out too much on both.

**1,000 at once over REST** (2026-12-26, #1566): one process of the app in production, with 10 connections, and each database with two processor cores and without a disk. Three rounds each, on both databases, for one tent, for one to three of ten chairs, and for 1,000 tents.

- **All of it was right:** one booking for the tent, never more than ten chairs, and each "yes" was saved, by a count over the bookings themselves.
- **95 of 100 had their answer after 2.1 to 2.2 seconds, and not after 250 ms.** Of 1,000 people with a tent each, 490 to 516 got it on PostgreSQL, and 353 to 432 on MariaDB. The others heard `system.busy`, because they had no connection within 2 seconds.
- **The cause is the process of the app, and not the wait for a tent.** It filled its one core with 165 to 245 bookings in a second, and the database used about half of its two. For 250 ms, about 60 people at once are the most for one process, by calculation.
- **It holds up everybody else too:** of the requests that read another tent meanwhile, one every 100 ms, about half were refused as well in five of six rounds.
- Rule 25 was not reached: the wait for a connection ended first. It counts when few wait for somebody who is slow.

**Not tried yet:** rule 18 on a cluster. With changes on two servers of a cluster at once, 9 to 58 of 100 requests needed more than 3 tries and would have heard `system.busy`. That way is experimental (DAT-15).

## Not decided here

- How a whole collection with `takes` is removed. It waits until contracting can remove a table.

## Changes to other RFCs

- **RFC 13:** `takes`, rules 1 to 8. **RFC 18 and 19:** the change of rule 29 and its steps.
- **RFC 23:** `allocation.taken` in step 11, and rule 25 beside its rule 10.
- **RFC 24:** `turn`, `sys_taken`, and rule 14 after its rule 8. **RFC 25:** rule 26, by rule 23 here.
- **RFC 43:** rule 33, a job that hears `allocation.taken` has failed at once.
- **RFC 36:** any code with `allocation.` has the status 409.

## Changes

- 2026-12-23, rule 27: only letters with a capital and a small form lose their signs, and NFC comes at the end too. Found while building: `≠` would have become `=`, and one text could have had two folded forms.
- 2026-12-23, rules 12, 16, 22, 24, 30 and 31: restoring is not limited to 20 things (S-015), does not ask for a time that is over, and says which collection is in the way. A wrong value that comes from code is `action.failed`.
- 2026-12-26, rules 14, 15, 16, 23, 24 and 30, before the first slice: what is written after giving out, that the list of changes says which records are looked at, what a job does, and how large a statement is. A restore no longer names the collection in the way: that told of records that the person may not read.
- 2026-12-26, rules 17, 18 and 29, and the index, with the first seats: `value` stands before `ends_at`. Without it, each booking of an event with many seats would read all of them while the others wait. All things are locked by one statement, so that 500 of them are not 500 waits for the network. A migration could have given all records the same seat.
- 2026-12-26, rule 25: it holds over several tries, and for a wait that the database ends. And what 1,000 at once showed: the 250 ms of S-015 are not reached.
- 2026-12-26, rules 30 and 31: what is counted, with entries that count already, without `after`, and with fill values. `take` is called `takeAnew`. And the numbers for 1,000 at once are those of production: the first ones came from an app in development, which checks each statement twice.
- 2026-12-26, rules 15 and 17: a new record is not read back, and a single thing is not locked before it is raised.
- 2026-12-26, rules 29, 30, 32 and 33, with the migration itself: one sentence for everything that can make a record count as canceled, a plugin that is disabled and comes back, and what happens if somebody else was first.
