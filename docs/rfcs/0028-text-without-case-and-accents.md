# RFC 28: Text without case and accents

Status: accepted

Stories: S-050.1 and S-050.2, the parts on case and accents

Decisions used: DAT-01, DAT-16, DAT-21, DAT-41

Decisions added or changed: none. It changes RFC 17, 19, 21 and 27, as listed under "Changes to other RFCs"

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

1. The folded form is what `fold` of RFC 40 rule 27 gives. It is in `conditions`, and there is no second one. So `ß`, `ø`, `æ` and `ł` stay letters of their own, and so do the vowel signs of Hindi and the marks of Japanese.
2. It never has more characters than the text in NFC, so it fits into a column of the same type.
3. Its table of characters has the number 1 (`foldNumber`). Another table gets another number.

### Where it stands

4. A collection with at least one `string` has a **table of folded forms**. If a migration takes the last `string` away, the table goes with it while contracting, because the older release writes to it until then. `tablesOf` gives it right after the table of the collection and those of its links.
5. Its name is `sys_fold1_<table>_<hash>`. The 1 is the number of rule 3. `<table>` is cut to 40 characters, and the hash is made as in RFC 17 rule 19 from `["fold1", table]`.
6. It has `workspace_id` and `id`, which are its primary key, and one column for each `string`. That has the name and the type of the one in the table of the collection, and may be empty.
7. A foreign key on `(workspace_id, id)` points to the record, with `ON DELETE CASCADE`. A folded form is made from the record and has no history, so nothing is lost with it.
8. It has an index for `title`, if that is a `string`, and for each `string` that comes first in an index of the collection. The columns are `workspace_id`, the string and `id`, in the form of RFC 17 rule 16.
9. A `text` has no folded form. Whoever looks for words in long texts needs the search (DAT-34).
10. No column here has a default, and neither has that of a `string` in the table of the collection (RFC 17 rule 9). So a text that an older release does not know is empty in both, and a search never says anything else than the record.

### Keeping it right

11. Whoever writes a `string` of a record writes its folded form in the same transaction, in the row that the lock of the record covers. If there is no such row yet (rule 15), it makes one with all the texts of the record. In `data`, one function does both, and no other writes to either table. Only a new member is made elsewhere, by `addMember`, with both rows (RFC 50 rule 5).
12. `fill` of RFC 19 does the same.
13. If no `string` of a record changes, its row here is not written.
14. As long as the collection has a `string`, each record has its row here, also if all its texts are empty.
15. When a migration gives a collection its first `string`, expanding makes the table, if it is not still there from an earlier `string`, and `work.fold` adds the row for each record that is there. The older release makes records without one, so contracting does it once more for those that have none.
16. Until contracting is done, a record without a row counts as one whose texts are empty. Looking for such records costs time in each question. So at the start `database` names the collections that got their first `string` in a migration that is not contracted, and `data` looks only there. An empty list is the usual case, and means that it looks nowhere. Only without a list, as in a test that opens `data` alone, does it look everywhere.
17. Another number of rule 3 means a new table beside the old one, filled in the same way, and an RFC that says when questions change over.

### Asking

18. RFC 21 gets `ieq`, `icontains` and `istartsWith`, for `string` and only in the kind `filter`. Both sides are folded, and then compared as `eq`, `contains` and `startsWith` do.
19. Conditions for access have none of these: a right should not depend on what counts as the same letter.
20. A value whose folded form is empty, such as a lone accent, is `input.invalid` for `icontains` and `istartsWith`: it would fit everything.
21. A list can now be sorted by a `string`, also one of a related record. It goes by the folded form. If two are the same there, the next field of `sort` decides, and the ID at the end. That holds for a `unique` text too, because `X1` and `x1` are two values with one folded form. So it never stands alone in the order, as a unique field of another type does (RFC 27 rule 22), and it says where its empty values stand, like any other text.
22. `lt`, `lte`, `gt` and `gte` go by the exact characters, as before.
23. Groups stay as RFC 27 rule 34 has them: by the exact text, and in its order.
24. The mark of a page holds the folded form of the last record. The number of rule 3 is part of the order's number (RFC 27 rule 23).
25. `ieq` and `istartsWith` narrow a list for `contains` and `icontains` if rule 8 gives the field an index. `icontains` needs that as `contains` does (RFC 27 rule 41), with the same two exceptions.
26. A statement reads folded forms only by a join to the record, on `workspace_id` and `id`. The rights stand on the record, so they hold here as well.
27. No answer has a folded form, and no code of an app or a plugin gets at one.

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

The keys have names as in RFC 17 rule 18. In `database`, `Table` gets `folds?: 1`, which is there only for such a table. `Key` gets `onDelete?: "cascade"`. `RecordWork` gets:

```ts
fold(task: { readonly workspaceId: string; readonly collection: Ref; readonly ids: readonly string[] }): Promise<void>; // rule 15, at most 1,000 IDs
```

## Errors

| Code                                                | When                                               | What the caller can do               |
| --------------------------------------------------- | -------------------------------------------------- | ------------------------------------ |
| `input.invalid`                                     | Rule 20, and `ieq` and its like for another type   | Correct the named place              |
| `access.invalid_rule`                               | Rule 19                                            | Use `eq`, `contains` or `startsWith` |
| `data.query_too_large`, `access.field_not_readable` | As in RFC 27: the right to the field itself counts | As there                             |

## Security and tenancy

- **A folded form is personal data** as much as the text. It goes with the record when that is deleted, and is written anew when a value is removed for good (RFC 25). The trash and the history hold none.
- **Workspaces:** the table has `workspace_id`, and rule 26 ties it in each statement (RFC 16 rules 52 to 65).
- **Two at once:** both change the row of the record first, so they wait for each other there.
- **A crash halfway** leaves neither text nor folded form (rule 11).
- **`ieq` never decides who somebody is.** An action that looks for the address of an account with it finds `jose@example.com` for the owner of `josé@example.com`. If it then sends a new password to the typed address, the account is taken over. Addresses, sign-in names and codes are compared with `eq`.
- **Names that look alike** are not made equal: Cyrillic `а` and Latin `a` stay two.

## Changes to other RFCs

- **RFC 17:** the tables of rules 4 to 8. They count neither towards the 63 indexes nor towards the weight of the collection. RFC 13 rule 51 allows at most 31 texts, which fit here as well.
- **RFC 18 and 19:** adding, removing and renaming a `string` does the same here, in the same step. A rename keeps the first name. `work.fold` for rule 15.
- **RFC 21:** the three operators of rule 18.
- **RFC 24 and 25:** saving, restoring and removing for good write both tables (rule 11).
- **RFC 27:** rules 17, 22, 23, 24 and 41 there follow rules 21, 24 and 25 here. In rule 22, a unique `string` no longer stands alone.
- **RFC 37:** nothing. A filter in the address and the description take the three operators from RFC 21 rule 4.

## What we did not choose, and why

| Alternative                                    | Why not                                                                                                                                                                    |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A second column in the table of the collection | No join, and an index on `status` and `subject` together would help a sorted list. But MariaDB counts 2,050 of its 65,535 bytes for each: 15 texts in a collection, not 31 |
| Only for fields that the schema marks          | Less to store. But S-050 promises it for each text, and a list would change its order with a mark that nobody thinks of                                                    |
| The collations of the databases                | Nothing to store. But both differ, and an upgrade of the server changes the order under an index                                                                           |
| `toLowerCase` and `normalize` at run time      | No file. But two versions of Node.js in one release could differ, and `Σ` at the end of a word gets another small letter than inside it                                    |
| A `fold` of its own, beside that of RFC 40     | Lists could ignore more than things that are given out once. But then two texts are the same in one place and not in the other                                             |
| Removing every accent sign of Unicode          | One short rule. But `हिन्दी` would become `हनद`                                                                                                                             |

## Left out

- Unique values without regard to case. They need a form that keeps accents, so that `resume` and `résumé` do not collide. What is given out once goes by the form of this RFC (RFC 40 rule 12).
- The order of one language, such as Swedish (S-050).
- `ß` as `ss`, and letters of full and half width. The search can do more (DAT-34).
- Fields inside JSON, which do not exist yet.

## How to test it

| Rules    | Test                                                                                                                                                                                                                                                                |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 3   | `fold` itself has the tests of RFC 40. A name of 512 characters of which each has an accent is saved                                                                                                                                                                |
| 4 to 10  | The statements for a collection with none, one and 31 texts, on both databases. A release from before two migrations, neither contracted, of which the second one adds a text with a default or gives the first one a default: its records are empty in both tables |
| 11 to 14 | After 1,000 generated changes, also with two at once and with some undone: each row equals what `fold` gives for the record                                                                                                                                         |
| 15, 16   | A first `string` for 10,000 records while an older release adds more. One of those is changed by the newer release before contracting: its row is there and whole                                                                                                   |
| 18 to 20 | Each operator on both databases and in memory: the same records. A lone accent                                                                                                                                                                                      |
| 21, 24   | `Zebra`, `apple`, `Äpfel`, an empty one, `Apple`: in both directions, in pages of one. The same with a `unique` text that has `X1`, `x1` and an empty one                                                                                                           |
| 26       | A hidden customer with the name that is looked for: not found, also not by the order                                                                                                                                                                                |

**Tried with `fold` as it is built:** over all characters of Unicode, none gets longer, and folding twice changes nothing. In 400,000 random texts, the folded form of a part was always a part of the folded form of the whole, so `icontains` finds what `contains` finds. One exception is known: where a stray accent sign stands inside a Korean syllable, its first half alone is not found.

**Tried on PostgreSQL 16 and MariaDB 11.8,** 20 times each, with 100,000 tickets of which half are hidden. It was done with an earlier table of characters, which changes nothing about the statements:

| What                                                                 | Passed if              | PostgreSQL     | MariaDB         |
| -------------------------------------------------------------------- | ---------------------- | -------------- | --------------- |
| The first and a later page by `subject`, with the join               | Below 50 ms            | At most 1.3 ms | At most 32.6 ms |
| The same with `status` is `open`, which 20,000 fit                   | Below 500 ms           | At most 2.9 ms | At most 27.3 ms |
| Saving a ticket with ten texts, against one without the second table | At most a third longer | 21 percent     | 22 percent      |

Without `nulls first`, which RFC 27 rule 22 asks for, PostgreSQL did not read the index and took up to 97.9 ms.

## Changes

- 2026-12-23, rule 10: no default in either table. A record of an older release had the default, but no folded form.
- 2026-12-24, rules 4, 14 and 15: when the table goes after the last `string`.
- 2026-12-24, rule 16: where missing rows are looked for. On MariaDB, looking took 490 ms with 100,000 records, and grows with them.
- 2026-12-24, by RFC 50 rule 5: the name of a member has a folded form too, and it is empty for a member without a name.
- 2026-12-24, rule 25: the exceptions of RFC 27 rule 41.
