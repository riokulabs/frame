# RFC 76: A migration changes records by code

Status: accepted

Stories: S-088.1, S-088.4

Decisions used: OPS-01 (Agreed), DAT-27, BEH-10 (Recommended)

Decisions added or changed: None

## Summary

A new release needs a field that the old records do not have, such as a full name from two others. The developer writes a function for one record. The run calls it for all of them, goes on after a stop, and overwrites nothing that somebody entered.

This is the first of two designs for [S-088](../specs/S-088-change-the-records-in-a-migration.md). The second one is about a field that gets another type or loses an option, and about both releases reading what the other wrote.

## Example

`fullName` is new in the schema. `npx fw-dev migrate plan --code=customer` writes the beginning of `migrations/next.ts`, and the developer fills it in:

```ts
import { changeRecords } from "@riokulabs/frame";
import type { After, Before } from "./next.types.ts";

export default changeRecords<Before, After>()("customer", {
  from: ["first", "last"],
  to: ["fullName"],
  change({ first, last }) {
    return { fullName: [first, last].filter(Boolean).join(" ") || null };
  },
});
```

```text
$ npx fw-dev migrate try
customer: 48,210 records. 48,195 get a value, 0 become empty, 12 have nothing to read, 3 are left
  too long for "fullName": 0198c1… (Acme), 0198c4… (Acme), 0199a0… (Birch, in the trash)
```

With Prisma or TypeORM, in NestJS too, this is SQL by hand or a script of one's own. It can run twice, stop in the middle, and leaves no trace in a history. In Rails, code in a migration breaks later, because it uses the models of today.

## Rules

### What the developer writes

1. The code of a migration stands beside its file and has its name: `migrations/next.ts`, and once it is finished `migrations/<UTC time>-<slug>.ts`. Its default export is what `changeRecords` gives, or a list of these.
2. `migrate plan` writes `next.types.ts` beside it, with the fields of each collection before and after this migration. `finish` gives it the new name too, also in the line that imports it. It is written once there is code, or with `--code`. So the code still compiles when the schema of today is another one.
3. `from` names fields before the migration, also one that it removes. `to` names fields that are new in it. A field stands in `to` once in the whole migration.
4. A field in `to` is a `string`, `text`, `integer`, `decimal`, `money`, `boolean`, `date`, `datetime` or `enum`. Any other one, a `unique` one, and a collection that is append-only give `migration.unsupported_change`.
5. A field in `to` has no fill value besides, and needs none if it is required. One gives `migration.invalid_fill`.
6. `change` gets the values in `from` as `data` gives them, `null` for a missing one, and nothing else. It gives each field in `to` and no other one.
7. The file imports only from the framework: `changeRecords`, `Decimal`, `Money`, and its types. Another file, another package and any other name of the framework are refused when it is loaded. Three kinds of names are not refused, because the code gets nothing with them (rule 16): a module of Node.js such as `node:fs`, a path into the folder of the process itself, and an address with `data:`.
8. What breaks rule 1, 3 or 7 gives `migration.invalid_code`, when planning and when finishing.

### What the plan says

9. The plan shows each `from` and `to`. It asks no database.
10. `plan` and `finish` both work this out from the code as it is then, `finish` also for a correction (rule 13). They name a role and both fields if the role may read a field in `to`, and may not read one in `from` for the same records. Only the same condition for both, or none for `from`, counts as the same. If an access rule compares a field in `to`, they name the role and the field. For a field in `from` that this migration removes, no role says any more whether it could be read, so each role that may read the new one is named. If the app cannot be loaded, they say that nobody has looked.
11. If a field in `from` is `personal` and one in `to` is not, `finish` gives `migration.confirm_loss` until there is a yes. A field without the mark counts as `personal`, and one that gets the mark in this migration does too.

### Correcting it

12. The file of the migration gets `code`: the SHA-256 of the code, with `\n` at the end of each line, what stands in `from` for each field in `to`, and the yeses of rule 11. None of it counts for `hash`, so the migration stays the same one for the journal and for the migrations after it.
13. If the code is missing, or is another one than `code` says, everything that reads the migrations gives `migration.changed`. `finish` writes `code` anew for a migration that is finished. The correction may change `change` and `from`, and asks for the yes of rule 11 again if `from` has another `personal` field. If it changes the collections or `to`, that is `migration.invalid_code`. **Code that no finished migration knows** gives `migration.changed` too: a `.ts` beside a migration without `code`, and one whose name fits no migration. Somebody believes that it ran. `next.ts` and the files with types do not count, and `finish` never takes such code in afterwards.
14. The journal keeps `code` too, once the migration was expanded to its end. If it is another one then, and the migration is not contracted, `expand` and `contract` give `migration.changed`. A database that was made without running the code (rule 23) has none there, and takes each.
15. Where it was not expanded to its end, `expand` begins anew with the corrected code. What the code before it did counts no more, also if that one comes back.

### Where it runs

16. The file is only ever loaded in a process of its own, also by `plan` and `finish`, which get `from` and `to` from there. For each process, the run makes a new folder that only its own account can open. In it are the text of the file and copies of the part of the framework that the file may import: ordinary files, and never a link. The process has the permissions of Node.js: it can read this folder and its own program, and can write nothing, start nothing and reach no network. The folder goes when the process ends. It gets no variable of the environment, and at most 128 MB for its heap. **What it cannot keep out, or only in part:** the functions with which Node.js sends a signal to another process are taken away before the code is loaded, and `os.setPriority` is not. On Linux, the run also looks at all of its memory every 50 ms and ends it above 512 MB, and tells the system to end it first when memory runs out. A record that needs more is left (rule 19). On macOS and Windows, only the limit of the heap holds.
17. Its time zone is UTC. The clock and chance throw there: `Date()`, `Date.now()`, `new Date()` without a value, `Temporal.Now`, `performance.now()`, `Math.random()`, `crypto.randomUUID()` `crypto.getRandomValues()`, and `Intl.DateTimeFormat` without a value.
18. The run gives it at most 1,000 records at a time, of 8 MB together and all of one company. A record that is larger goes alone. For each group, the file is loaded anew, so a variable in it is empty again. **A process sees the records of one company alone:** the next one gets a new process, because the code can keep a value where loading anew does not reach, such as on `globalThis`, on a prototype or in `process.env`. After 5,000 groups, a new process begins too, because each loading keeps some memory. With several companies, up to 4 processes work beside each other: never more than the computer has processors, and never so many that they could take more than half of the memory that is free. There is no setting for it. The code never sees a connection or a password.
19. If no answer comes for 30 seconds, or the process ends, the records of this group are given one by one, with a second for each. One that gets no answer is left. After 100 of these in a row, the run ends with `migration.invalid_code`.

### What comes back

20. Each group is worked out twice, the second time in the opposite order and with the file loaded anew. If a record gets two different results, the run ends with `migration.invalid_code`, and nothing of this group is saved.
21. The run itself checks the answer, outside of that process: as many results as records, only the fields in `to`, and values that fit. An answer that nobody asked for ends it with `migration.invalid_code`.
22. What the code prints goes nowhere. The run says that it printed something, and not what.

### While expanding

23. After the new columns are there, the run goes through all records. A new, empty database does not run the code.
24. The table gets a column `sys_by_code_` until `contract`. The name of a field never ends with `_`, so the app can have no such column. In it stands, for each field in `to`, a digest of the value that the run has saved there last, with a random salt. Nobody can ask for this column. If somebody's values are removed from the history (RFC 25 rule 36), their digests go too.
25. **A record keeps what it has in a field in `to` if that is not what the run has saved there last.** So what a person entered stays, however short the history is kept. A field that is empty and was never worked out is worked out. So that the database never fills it for the older release, the column of a field in `to` gets its `default` only while contracting, and not by RFC 19 rule 3.
26. If the result is what the record has already, nothing is saved but the digest. So a run that goes on after a stop, or begins anew, changes nothing twice.
27. The run saves in groups, in the way of [RFC 19](./0019-running-a-migration.md) rules 31, 34 and 35: `version` rises, `edit_version` does not, the cause in the history is `migration`, and no permission, hook or guard is asked. Its rules 32 and 33, which pass on what is not empty, do not hold here.
28. No lock is held while the code works. If a field in `from` or `to` changed meanwhile, the record is worked out again.
29. For a record in the trash, the value and the digest go into its row in `sys_trash`. If the older release deleted it, the value stood there by the name of its column: that one goes. Its version stays, and the history gets no entry: restoring gives it one, and the next version ([RFC 25](./0025-deleting-restoring-and-history.md) rule 24). Restoring knows `sys_by_code_`: it comes back if the table has it, and is left out if not. It never counts as a column of a newer release (RFC 25 rule 27).

### What is left

30. A record is left if `change` throws, or gives a promise, nothing at all, or a value that its field does not allow. It stays as it is, and the others go on.
31. If any is left, `expand` goes on with the other collections, names all that is left together, and ends with `migration.records_left`. The new release does not start, and the old one goes on.
32. The run says how many records got a value, had something to read and are empty now, had nothing to read, kept what was entered, and are left. For each reason why one is left, it gives the number, and the workspace and ID of 20 at most, with a word for those in the trash.
33. After records were corrected in the old release, `expand` works out what is left. It goes through all of them, and rule 26 keeps the rest as it is.
34. No message has a value of a record, or the text of what `change` threw. It has the line and the column in the code, as two numbers.

### While contracting

35. Before anything is made binding or removed, all of it happens once more, by rules 25 to 34. At the end, the digests of this migration's fields go, and the column itself when no other migration that was expanded needs it.
36. A change of a field in `from` counts whichever release made it, because nobody can tell them apart. So if somebody changes `last` in the new release, `fullName` follows with `contract`, unless they entered another one. The guide says so.

### Trying it

37. `migrate try` works everything out on a database, by rules 25, 30, 32 and 34, and saves nothing. It works before the migration is finished, and needs none of the new columns.

## Tables and types

`sys_by_code_` is `jsonb` or `json` and may be empty, so it is added at once, and an older release can go on writing rows without it. The file of a migration gets `code` after `hash` ([RFC 18](./0018-planning-a-migration.md) rule 3). `changes` has nothing of the code: RFC 18 rule 31 stays as it is.

```ts
export declare function changeRecords<Before, After>(): <
  C extends keyof Before & keyof After & string,
  From extends keyof Before[C] & string,
  To extends keyof After[C] & string,
>(
  collection: C,
  code: {
    readonly from: readonly From[];
    readonly to: readonly To[];
    change(record: Readonly<Pick<Before[C], From>>): Pick<After[C], To>;
  },
) => RecordChange;
```

```text
packages/core/database/src/run/by-code/   change.ts  closed-process.ts
packages/core/cli/src/commands/           migrate-try.ts
```

## Errors

| Code                           | When                          | What to do                                                                                                                            |
| ------------------------------ | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `migration.invalid_code`       | Rules 8 and 19 to 21          | Change the code. The message names the line and what is wrong                                                                         |
| `migration.unsupported_change` | Rule 4                        | Another field, or an action of the app                                                                                                |
| `migration.invalid_fill`       | Rule 5                        | Take the fill value out                                                                                                               |
| `migration.confirm_loss`       | Rule 11                       | Say yes, or mark the new field `personal`                                                                                             |
| `migration.changed`            | Rule 13                       | Bring the code along to this server, or `finish` it again                                                                             |
| `migration.changed`            | Rule 13, code of no migration | Take the file out. If the migration ran nowhere yet, plan it again with the code. If it did, fill the field with an action of the app |
| `migration.changed`            | Rule 14                       | Contract this database with the code as it was. After that, it asks for the code no more. One that is only for testing is made anew   |
| `migration.records_left`       | Rules 31 and 35               | Correct these records or the code, and run it again                                                                                   |

## Security and tenancy

- **`expand` runs with the account that may change tables.** That is why the code runs where rule 16 puts it. Until now, no command for migrations runs code of the app, and their help says so. From now on, `plan`, `finish`, `try`, `expand` and `contract` do, and it has to say what the closed process keeps out.
- **Two companies are kept apart** by rule 18, and rule 20 notices what gets past it. The code could still put something into `globalThis` on purpose. It is the code of the app, which its developer writes and reviews.
- **The closed process is there for mistakes.** `--permission` is no wall against somebody who means harm, and does not stop signals to other programs of the same account, also not to the run. So no foreign code may ever run there.
- **A value goes into the history** like any other change, with `migration` as the cause. A `personal` value does not become an ordinary one without a yes (rule 11).
- **Two runs at once** are kept apart by the lease (RFC 19 rule 16).

## What we did not choose, and why

| Alternative                                 | Why not                                                                                                                 |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| The code gets `data` and can ask for others | It would depend on the schema and the rights of today, and its result on the order. It can come later, for reading only |
| SQL of the developer                        | Faster, but different on both databases, without a history, and it can reach every company                              |
| Only while contracting                      | Simple. But the new release would run for a day without its values                                                      |
| The history says what a person entered      | An app may keep it for 30 days only, and contract later. Then the run would write over what somebody entered            |
| The digest counts for `hash`                | A corrected code would then be another migration, for which the journal has no start                                    |

## Left out

- **The second design (S-088.2, S-088.3):** another type for a field, an option or a state that goes, and what each release reads while both run. Until it is built, a change of `last` in the old release reaches `fullName` when `expand` runs again or with `contract`, and not within a minute.
- Data that a plugin changes for its own new version (FND-14).
- Values from other records, and one record that becomes several.

## Order of building

| Slice | What                                               | After                     |
| ----- | -------------------------------------------------- | ------------------------- |
| 1     | Rules 1 to 34: writing it, the plan, and expanding |                           |
| 2     | Rule 37: `migrate try`                             | 1                         |
| 3     | Rules 35 and 36: contracting                       | 1, and rules made binding |

## How to test it

On both databases:

1. Killed in the middle of 3,000 records, and gone on: each has its value, and one entry for it in the history.
2. Somebody enters another `fullName` in the new release, and the old one changes `last` of that record and of another, then the history is emptied, then `contract`: the first keeps what was entered, and the second has the new name.
3. (S) A variable that keeps the last name, with two companies: no value gets from one to the other, and the run ends with `migration.invalid_code`. Code that reads a file, connects, starts a program and looks for the password: it gets nothing.
4. Two migrations with code for one collection, and only the first is contracted: what the old release then writes still reaches the field of the second. A record that is deleted in between can be restored.
5. (S) `from` gets the old field only after `plan`, and once more only with a correction. Each time, `finish` names a role that reads everything `except` the old field, and one that reads it only for its own customers.
6. One record does not fit: all others are done, the new release does not start, and no message has a value of it, also if the code prints it. After the code was corrected, `expand` ends well, and a value that was worked out with the old code is the new one.

**Tried** with Node.js 26: the process of rule 16 starts in 76 ms and changes 200,000 records in 0.7 seconds without a database. In it, reading a file, writing, starting a program, `connect` and `fetch` all gave `ERR_ACCESS_DENIED`. Rules 17, 18 and 20 noticed a kept variable, `randomUUID` and the time of day. Loading the file anew took about 1 ms for each company, and working out 200,000 records twice 1 second. **Not tried:** a database.
