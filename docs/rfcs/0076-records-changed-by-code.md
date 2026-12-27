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
customer: 48,210 records. 48,195 get a value, 12 become empty, 3 are left
  too long for "fullName": 0198c1… (Acme), 0198c4… (Acme), 0199a0… (Birch, in the trash)
```

With Prisma or TypeORM, in NestJS too, this is SQL by hand or a script of one's own. It can run twice, stop in the middle, and leaves no trace in a history. In Rails, code in a migration breaks later, because it uses the models of today.

## Rules

### What the developer writes

1. The code of a migration stands beside its file and has its name: `migrations/next.ts`, and once it is finished `migrations/<UTC time>-<slug>.ts`. Its default export is what `changeRecords` gives, or a list of these.
2. `migrate plan` writes `next.types.ts` beside it, with the fields of each collection before and after this migration. `finish` gives it the new name too, also in the line that imports it. So the code still compiles when the schema of today is another one.
3. `from` names fields before the migration, also one that it removes. `to` names fields that are new in it. A field stands in `to` once in the whole migration.
4. A field in `to` is a `string`, `text`, `integer`, `decimal`, `money`, `boolean`, `date`, `datetime` or `enum`. Any other one, a `unique` one, and a collection that is append-only give `migration.unsupported_change`.
5. A field of a plugin, also of one that comes back, may stand in both.
6. `change` gets the values in `from` as `data` gives them, `null` for a missing one, and nothing else. It gives each field in `to` and no other one.
7. The file imports only `changeRecords` and its types.
8. What breaks rule 1, 3 or 7 gives `migration.invalid_code`, when planning and when finishing.
9. A required field in `to` needs no fill value.

### What the plan says

10. The plan shows each `from` and `to`. It asks no database.
11. The plan names a role and both fields if the role may read a field in `to`, and may not read one in `from` for the same records. Only the same condition for both, or none for `from`, counts as the same. If an access rule compares a field in `to`, it names the role and the field.
12. If a field in `from` is `personal` and one in `to` is not, `finish` gives `migration.confirm_loss` until there is a yes.

### Correcting it

13. The `hash` of a finished migration covers its code. `finish` can be called again for the last migration if only its code changed.
14. A database where the migration was expanded to its end with another hash gives `migration.changed`. Where it was not, `expand` begins anew with the corrected code.

### Where it runs

15. The function runs in a process of its own, with the permissions of Node.js: it can read this file and the framework, and can write nothing, start nothing and reach no network. It gets no variable of the environment, and at most 128 MB for its heap. The folder of the framework is named by its real path.
16. The clock and `Math.random()` throw there: `Date.now()`, `new Date()` without a value, and all of `Temporal.Now`.
17. The run gives it the values of 1,000 records at a time, and all of one company. For each group, the file is loaded anew, so a variable in it never reaches another company. The code never sees a connection or a password.
18. If no answer comes for 30 seconds, the process is ended. These records are then given one by one, with a second for each, and one that gets no answer is left.

### What comes back

19. Each group is worked out twice, the second time in the opposite order and with the file loaded anew. If a record gets two different results, `expand` ends with `migration.invalid_code`, and nothing of this group is saved. So code that remembers something from one record for the next, or makes a random value, is noticed.
20. The run itself checks the answer, outside of that process: as many results as records, only the fields in `to`, and values that fit. An answer that nobody asked for ends it with `migration.invalid_code`.
21. What the code prints goes nowhere. The run says that it printed something, and not what.

### While expanding

22. After the new columns are there, each record is worked out, also those in the trash. A new, empty database does not run the code.
23. The run saves by [RFC 19](./0019-running-a-migration.md) rules 31 to 35: in groups, with the history, and without permissions, hooks and guards. The cause in the history is `migration`.
24. No lock is held while the code works. If a field in `from` changed meanwhile, the record is worked out again.
25. If anything but a migration has set a field in `to`, the record keeps what it has.
26. If the result is what the record has already, nothing is saved. So a run that goes on after a stop, or begins anew, changes nothing twice.

### What is left

27. A record is left if `change` throws, or gives a promise, nothing at all, or a value that its field does not allow. It stays as it is, and the others go on.
28. If any is left, `expand` ends with `migration.records_left`. The new release does not start, and the old one goes on.
29. For each reason it gives the number, and the workspace and ID of 20 at most, with a word for those in the trash. It also says how many had a value to read and now have none.
30. After records were corrected in the old release, `expand` works out what is left. It goes through all of them, and rule 26 keeps the rest as it is.
31. No message has a value of a record, or the text of what `change` threw. It has the line and the column in the code, as two numbers.

### While contracting

32. Before anything is made binding or removed, all of it happens once more, by rules 24 to 31. So what the old release wrote since comes along.

### Trying it

33. `migrate try` works everything out on a database, by rules 27, 29 and 31, and saves nothing. It works before the migration is finished, and needs none of the new columns.

## Tables and types

No table changes.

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

| Code                           | When               | What to do                                                    |
| ------------------------------ | ------------------ | ------------------------------------------------------------- |
| `migration.invalid_code`       | Rules 8, 19 and 20 | Change the code. The message names the line and what is wrong |
| `migration.unsupported_change` | Rule 4             | Another field, or an action of the app                        |
| `migration.confirm_loss`       | Rule 12            | Say yes, or mark the new field `personal`                     |
| `migration.changed`            | Rule 14            | Bring the code back as it was, and write a new migration      |
| `migration.records_left`       | Rules 28 and 32    | Correct these records or the code, and run it again           |

## Security and tenancy

- **`expand` runs with the account that may change tables.** That is why the code runs where rule 15 puts it. Until now, `expand` runs no code of the app at all, and its help has to say what is different.
- **Two companies are kept apart** by rule 17, and rule 19 notices what gets past it. The code could still put something into `globalThis` on purpose. It is the code of the app, which its developer writes and reviews.
- **The closed process is there for mistakes.** `--permission` is no wall against somebody who means harm, and does not stop signals to other programs of the same account. So no foreign code may ever run there.
- **A value goes into the history** like any other change, with `migration` as the cause. A `personal` value does not become an ordinary one without a yes (rule 12).
- **Two runs at once** are kept apart by the lease (RFC 19 rule 16).

## What we did not choose, and why

| Alternative                                 | Why not                                                                                                                 |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| The code gets `data` and can ask for others | It would depend on the schema and the rights of today, and its result on the order. It can come later, for reading only |
| SQL of the developer                        | Faster, but different on both databases, without a history, and it can reach every company                              |
| Only while contracting                      | Simple. But the new release would run for a day without its values                                                      |
| A table that says which records are done    | A row for each record. Working out a value again costs little, and rule 26 saves nothing then                           |

## Left out

- **The second design (S-088.2, S-088.3):** another type for a field, an option or a state that goes, and what each release reads while both run. Until it is built, a change of `last` in the old release reaches `fullName` when `expand` runs again or with `contract`, and not within a minute.
- Data that a plugin changes for its own new version (FND-14).
- Values from other records, and one record that becomes several.

## Order of building

| Slice | What                                               | After                     |
| ----- | -------------------------------------------------- | ------------------------- |
| 1     | Rules 1 to 31: writing it, the plan, and expanding |                           |
| 2     | Rule 33: `migrate try`                             | 1                         |
| 3     | Rule 32: contracting                               | 1, and rules made binding |

## How to test it

On both databases:

1. Killed in the middle of 3,000 records, and gone on: each has its value, and one entry for it in the history.
2. Somebody enters another `fullName` in the new release, and the old one changes `last` of that record and of another, then `contract`: the first keeps what was entered, and the second has the new name.
3. (S) A variable that keeps the last name, with two companies: no value gets from one to the other, and the run ends with `migration.invalid_code`. Code that reads a file, connects, starts a program and looks for the password: it gets nothing.
4. One record does not fit: all others are done, the new release does not start, and no message has a value of it, also if the code prints it. After it was corrected, `expand` ends well.

**Tried** with Node.js 26: the process of rule 15 starts in 76 ms and changes 200,000 records in 0.7 seconds without a database. In it, reading a file, writing, starting a program, `connect` and `fetch` all gave `ERR_ACCESS_DENIED`. Rules 16, 17 and 19 noticed a kept variable, `randomUUID` and the time of day. Loading the file anew took about 1 ms for each company, and working out 200,000 records twice 1 second. **Not tried:** a database.
