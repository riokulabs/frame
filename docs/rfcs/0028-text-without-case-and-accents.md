# RFC 28: Text without case and accents

Status: accepted

Stories: S-050.1 and S-050.2, the parts on case and accents

Decisions used: DAT-01, DAT-16, DAT-21, DAT-41

Decisions added or changed: none. It changes RFC 17, 19, 21, 24, 25 and 27, as listed under "Changes to other RFCs"

## Summary

Somebody who types `muller` wants to find `Müller`. PostgreSQL and MariaDB each have their own idea of that, and it changes with their versions. So `data` makes a second form of each text by itself, the **folded form**: small letters, without accents. The database compares only its characters.

The folded forms of a collection stand in a table of their own, beside the records. In the same table they would halve the number of texts that a collection can have.

## Example

```json
{
  "from": "customer",
  "where": { "field": "name", "op": "ieq", "value": "MULLER" },
  "sort": ["name"]
}
```

finds `Müller`, `Muller` and `müller`. With `"op": "eq"` only the exact text is found. Behind it are two rows:

| Table                       | `id`    | `name`   |
| --------------------------- | ------- | -------- |
| `customer`                  | `0192…` | `Müller` |
| `sys_fold1_customer_<hash>` | `0192…` | `muller` |

Sorted by `name`, the list is `Äpfel`, `apple`, `Zebra`: `f` comes before the second `p`.

## Rules

### The folded form

1. `fold` brings a text into the form NFC. Then it replaces each character by itself, with a fixed table. No character is looked at together with its neighbours.
2. The table comes from Unicode 17. A character that has a small letter becomes that, and loses each sign from U+0300 to U+036F that is part of it. `ς` becomes `σ`.
3. A sign from U+0300 to U+036F that stands alone is removed.
4. Nothing else changes. So `ß`, `ø`, `æ` and `ł` stay letters of their own. The vowel signs of Hindi, the points of Hebrew and the marks of Japanese stay too: without them these would be other words.
5. The folded form never has more characters than the text in NFC. A part of a text has a folded form that is a part of the folded form of the whole.
6. The table is a file in the package, with the number 1. A newer Node.js changes nothing in it. Another table gets another number.

### Where it stands

7. A collection with at least one `string` has a **table of folded forms**. `tablesOf` gives it right after the table of the collection and those of its links.
8. Its name is `sys_fold1_<table>_<hash>`. The 1 is the number of rule 6. `<table>` is cut to 40 characters, and the hash is made as in RFC 17 rule 19 from `["fold1", table]`.
9. It has `workspace_id` and `id`, which are its primary key, and one column for each `string`. That has the name and the type of the one in the table of the collection, and may be empty.
10. A foreign key on `(workspace_id, id)` points to the record, with `ON DELETE CASCADE`. A folded form is made from the record and has no history, so nothing is lost with it.
11. It has an index for `title`, if that is a `string`, and for each `string` that comes first in an index of the collection. The columns are `workspace_id`, the string and `id`, in the form of RFC 17 rule 16.
12. A `text` has no folded form. Whoever looks for words in long texts needs the search (DAT-34).
13. A column with a default has the folded default here. An older release that does not know the field then leaves the right value in both.

### Keeping it right

14. Whoever writes a `string` of a record writes its folded form in the same transaction, in the row that the lock of the record covers. In `data`, one function does both, and no other writes to either table.
15. `fill` of RFC 19 does the same.
16. If no `string` of a record changes, its row here is not written.
17. A record always has its row here, also if all its texts are empty.
18. When a migration gives a collection its first `string`, expanding makes the table, and `work.fold` adds the row for each record that is there. The older release makes records without one, so contracting does it once more for those that have none.
19. Until contracting is done, a record without a row counts as one whose texts are empty.
20. Another number of rule 6 means a new table beside the old one, filled in the same way, and an RFC that says when questions change over.

### Asking

21. RFC 21 gets `ieq`, `icontains` and `istartsWith`, for `string` and only in the kind `filter`. Both sides are folded, and then compared as `eq`, `contains` and `startsWith` do.
22. Conditions for access have none of these: a right should not depend on what counts as the same letter.
23. A value whose folded form is empty, such as a lone accent, is `input.invalid` for `icontains` and `istartsWith`: it would fit everything.
24. A list can now be sorted by a `string`, also one of a related record. It goes by the folded form. If two are the same there, the next field of `sort` decides, and the ID at the end.
25. `lt`, `lte`, `gt` and `gte` go by the exact characters, as before.
26. Groups go by the exact text. They stand in the order of their folded forms, and those with the same one in the order of their exact characters.
27. The mark of a page holds the folded form of the last record. The number of rule 6 is part of the order's number (RFC 27 rule 23).
28. `ieq` and `istartsWith` narrow a list for `contains` and `icontains` if rule 11 gives the field an index. `icontains` needs that as `contains` does (RFC 27 rule 41).
29. A statement reads folded forms only by a join to the record, on `workspace_id` and `id`. The rights stand on the record, so they hold here as well.
30. No answer has a folded form, and no code of an app or a plugin gets at one.

## Tables and types

```sql
CREATE TABLE "sys_fold1_customer_3f0c1b7a2e" (  -- the hash is an example
  "workspace_id" uuid NOT NULL,
  "id"           uuid NOT NULL,
  "name"         varchar(512) COLLATE "C",
  "city"         varchar(512) COLLATE "C",
  PRIMARY KEY ("workspace_id", "id"),
  FOREIGN KEY ("workspace_id", "id") REFERENCES "customer" ("workspace_id", "id") ON DELETE CASCADE
);
CREATE INDEX ON "sys_fold1_customer_3f0c1b7a2e" ("workspace_id", "name" NULLS FIRST, "id");
```

The keys have names as in RFC 17 rule 18. In `data`:

```ts
export const foldNumber = 1;
export function fold(text: string): string;
```

In `database`, `Table` gets `folds?: 1`, which is there only for such a table. `Key` gets `onDelete?: "cascade"`. `RecordWork` gets:

```ts
fold(task: { readonly workspaceId: string; readonly collection: Ref; readonly ids: readonly string[] }): Promise<void>; // rule 18, at most 1,000 IDs
```

```
packages/core/conditions/src/text/
  fold.ts  fold-1.generated.ts
scripts/
  make-fold-table.ts
```

`fold` stands in `conditions`, because `schema`, `database` and `data` need it too, and all of them may import that package. `make-fold-table.ts` writes `fold-1.generated.ts`, about 2,000 characters. It refuses to run with another version of Unicode than 17.

## Errors

| Code                                                | When                                               | What the caller can do               |
| --------------------------------------------------- | -------------------------------------------------- | ------------------------------------ |
| `input.invalid`                                     | Rule 23, and `ieq` and its like for another type   | Correct the named place              |
| `access.invalid_rule`                               | Rule 22                                            | Use `eq`, `contains` or `startsWith` |
| `data.query_too_large`, `access.field_not_readable` | As in RFC 27: the right to the field itself counts | As there                             |

## Security and tenancy

- **A folded form is personal data** as much as the text. It goes with the record when that is deleted, and is written anew when a value is removed for good (RFC 25). The trash and the history hold none.
- **Workspaces:** the table has `workspace_id`, and rule 29 ties it in each statement (RFC 16 rules 52 to 65).
- **Two at once:** both change the row of the record first, so they wait for each other there.
- **A crash halfway** leaves neither text nor folded form (rule 14).
- **`ieq` never decides who somebody is.** An action that looks for the address of an account with it finds `jose@example.com` for the owner of `josé@example.com`. If it then sends a new password to the typed address, the account is taken over. Addresses, sign-in names and codes are compared with `eq`.
- **Names that look alike** are not made equal: Cyrillic `а` and Latin `a` stay two.

## Changes to other RFCs

- **RFC 17:** the tables of rules 7 to 11. They count neither towards the 63 indexes nor towards the weight of the collection. RFC 13 rule 51 allows at most 31 texts, which fit here as well.
- **RFC 18 and 19:** adding, removing and renaming a `string` does the same here, in the same step. A rename keeps the first name. `work.fold` for rule 18.
- **RFC 21:** the three operators of rule 21.
- **RFC 24 and 25:** saving, restoring and removing for good write both tables (rule 14).
- **RFC 27:** rules 16, 17, 23, 34 and 41 there follow rules 24 and 26 to 28 here.

## What we did not choose, and why

| Alternative                                    | Why not                                                                                                                                                                    |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A second column in the table of the collection | No join, and an index on `status` and `subject` together would help a sorted list. But MariaDB counts 2,050 of its 65,535 bytes for each: 15 texts in a collection, not 31 |
| Only for fields that the schema marks          | Less to store. But S-050 promises it for each text, and a list would change its order with a mark that nobody thinks of                                                    |
| The collations of the databases                | Nothing to store. But both differ, and an upgrade of the server changes the order under an index                                                                           |
| `toLowerCase` and `normalize` at run time      | No file. But two versions of Node.js in one release could differ, and `Σ` at the end of a word gets another small letter than inside it                                    |
| Removing every accent sign of Unicode          | One short rule. But `हिन्दी` would become `हनद`                                                                                                                             |

## Left out

- Unique values without regard to case. Things that are given out once are compared like that (S-015), so it comes with their design. They need a form that keeps accents, so that `resume` and `résumé` do not collide.
- The order of one language, such as Swedish (S-050).
- `ß` as `ss`, and letters of full and half width. The search can do more (DAT-34).
- Fields inside JSON, which do not exist yet.

## How to test it

| Rules    | Test                                                                                                                                                                                                                                        |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 6   | `Müller`, `İstanbul`, `ΟΔΟΣ`, `Straße`, `Łódź`, `हिन्दी`, `が`, `й`, written once and split into letter and sign. For each character of Unicode: folding twice changes nothing, and it never gets longer. The file is what the script writes |
| 7 to 13  | The statements for a collection with none, one and 31 texts, on both databases. A default of `Äpfel`                                                                                                                                        |
| 14 to 17 | After 1,000 generated changes, also with two at once and with some undone: each row equals what `fold` gives for the record                                                                                                                 |
| 18, 19   | A first `string` for 10,000 records while an older release adds more                                                                                                                                                                        |
| 21 to 23 | Each operator on both databases and in memory: the same records                                                                                                                                                                             |
| 24 to 27 | `Zebra`, `apple`, `Äpfel`, an empty one, `Apple`: in both directions, in pages of one                                                                                                                                                       |
| 29       | A hidden customer with the name that is looked for: not found, also not by the order                                                                                                                                                        |

**Tried so far,** with Node.js 26.15.1 and Unicode 17: 2,044 characters change, none becomes longer than one character, and folding one by one gives the same as folding the whole for eight words of six scripts.

**Tried so far,** on PostgreSQL 16 and MariaDB 11.8, 20 times each:

- By `subject`: at most 1.3 milliseconds on PostgreSQL and 32.6 on MariaDB. Passed. Without `nulls first`, which RFC 27 rule 22 asks for, PostgreSQL did not read the index and took up to 97.9.
- With `status` is `open`: at most 2.9 and 27.3 milliseconds. Passed.
- Saving with ten texts: 21 percent longer on PostgreSQL and 22 on MariaDB. Passed.

What was asked, on both databases with 100,000 tickets of which half are hidden:

- The first and a later page, sorted by `subject`, with the join. Passed below 50 milliseconds.
- The same with `status` is `open`, which 20,000 fit. Passed below 500 milliseconds.
- Saving a ticket with ten texts. Passed if it takes at most a third longer than without the second table.

If one of the first two fails, the second column of the first alternative comes back, for the texts of an index only.

## Changes

None.
