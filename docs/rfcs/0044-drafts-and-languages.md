# RFC 44: Drafts and languages

Status: accepted as the way to store it. **Not to be built as it stands:** drafts and languages come after version 1, as plugins ([ADR 13](../decisions/adr/0013-drafts-languages-and-admin-come-later.md)). This page puts them into the core, so it is designed again first

Stories: S-044.3, and S-044.1 for one record. S-026.1 without change sets, and the first two criteria of S-026.4

Decisions used: DAT-06, DAT-13 (Agreed); DAT-12, DAT-22, DAT-25 (Recommended). DAT-23 needs a test and is not used

Decisions added or changed: none. DAT-40 (labels with all languages in one field) is not built here

## Summary

A collection can have languages, drafts, or both. A text in German and one in French are parts of one record, and two people can save them at the same moment. A draft is a second, unseen form of a record, and one action makes it public. Outside, a version stays one number, so nothing changes for the programs that exist.

Lists in a language, and publishing many pages in one step, wait for two tests and come with designs of their own.

## Example

```json
{
  "name": "page",
  "drafts": true,
  "languages": true,
  "fields": {
    "address": { "type": "string", "unique": true, "required": true },
    "price": { "type": "money" },
    "title": { "type": "string", "required": true, "perLanguage": true },
    "body": { "type": "text", "perLanguage": true }
  }
}
```

A page has the version 7. Tom and Ana both open it. Tom saves the German title and gives version 7: the page has 8 now. Ana saves the French title, and gives 7 as well. German has changed since, but she replaces nothing German, so her change is saved, and the page has 9. Then Olga, who also saw 7, saves another German title: `data.version_conflict`.

Eva writes a draft:

```
page.draft    { "target": "0192…", "language": "de", "title": "Winter sale", "price": { "amount": "19.00", "currency": "EUR" } }
              → { "id": "0192…", "version": 1 }          the version of the draft
page.publish  { "target": "0192…", "version": 1 }
              → { "id": "0192…", "version": 10 }         the version of the page
```

Until the second call, readers get the page as before.

## Rules

### What a schema file says

1. `drafts` and `languages` are `true` or absent. Each can stand alone.
2. With `languages`, a field may have `perLanguage: true`. At least one has it, and no field of a collection without `languages` does. Such a field cannot be a `state` or a relation.
3. A collection cannot have either if it is `global`, append-only (S-016), has `takes` (RFC 40) or a stored total (RFC 41). A field of the type `state` cannot stand in a collection with `drafts` yet.
4. `drafts` can be turned on for a collection that is full of records. The migration only adds tables, and fills none (rule 36). Turning it off is refused as long as there is a draft.
5. `languages`, and `perLanguage` of a field that exists, cannot be turned on or off later. A new field can have `perLanguage`. So an app that will ever have a second language says so before its first record.
6. A mistake against rules 1 to 5 is `schema.invalid_layers`, with the place.

### Versions

7. A record has one `version`. It rises with each public change, whatever part was changed.
8. A record has parts: the fields that all languages share, and the fields in one language, one part for each language that it has. Each part has its own `edit_version`: the `version` of the record when a value of this part was last replaced.
9. In a collection with `languages`, a `version` in a request is right if it is at most that of the record, and at least the `edit_version` of each part in which the change replaces something. In a transition and in deleting, it is compared with all parts. Otherwise it is `data.version_conflict`. `expectedEditVersion` is tested in the same way. In every other collection, RFC 24 rule 12 holds as it is.
10. A part that is not there counts as one with the `edit_version` 0, so a first French text needs no newer number.
11. `current` in the error names only fields of the parts that the change replaces.
12. A draft has a `version` of its own, which begins at 1. The rules 7 to 11 hold for it in the same way. A draft never changes the `version` of the record, its `updated_at` or its history. Otherwise a gap would tell that there is one.

### Languages

13. The languages of a workspace stand in `sys_language`: the tag, such as `de` or `de-AT` (BCP 47, at most 35 characters), and the list of up to three others that stand in for it. A language that is not there gives `input.invalid`. So do a fourth, and a circle.
14. `core.language.set` and `core.language.remove` change this. They need rights of the same names, and only a person can run them, as RFC 38 rule 12 has it: everybody else gets `access.person_only`. A fresh proof is not needed, because nobody gets a right by it. The order is read in the same transaction as the records, so it counts from the next request on every server. Removing a language leaves its texts where they are.
15. An action on such a collection has the input `language`. It is required if a field with `perLanguage` is given, and changes only this language. A text is never written into the language that stands in for another.
16. A change in a language that the caller may not read gives `access.denied`, whether there is a text or not.
17. Reading one record takes `language`, and `only: true` for no other. The answer has the shared fields, those of the first language in the order that has a text which the reader may read, and `language` with its tag. Values of two languages are never mixed.
18. If there is none, the fields with `perLanguage` are missing and `language` is `null`. It is the same if there is a text that the reader may not read, or only a draft.
19. Without `language` in the question, the answer has the shared fields alone. No language is guessed.
20. `<collection>.remove_language` deletes the text of one language, and counts as a replacing change of its part. The last text can be deleted too.

### Drafts

21. A record has at most one draft, with at most one part for each language. Whoever may read it (rule 42) and has the right to `<collection>.draft` may go on with it. Drafts of several people for one page come with change sets.
22. `<collection>.draft` makes or changes a draft. Without a target it begins a new record, whose ID is given out at once and which nobody else can see. With one, it begins with a copy of each public part that it changes. It keeps the `version` of the record from which this copy came, as `base`.
23. A draft may lack what is required. Everything else about a value is checked when it is saved.
24. `<collection>.publish` takes the target and the `version` of the draft. In one transaction it checks the draft, writes its parts into the record, and deletes them from the draft. With `languages`, it can also take `only`: a list of languages, and `shared` for the fields that all of them share. Then only these parts are published, and the others stay a draft. So `only: { languages: ["de"] }` leaves the price in the draft, `only: { shared: true }` publishes the price alone, and an `only` without a part is `input.invalid`. If the record was never public, its shared fields always go along, because it cannot exist without them. The answer has `left`, which names the parts that are still a draft.
25. It is one change of the record: one `version`, one entry in the history with the action `publish`, one event. The `created` event comes now, if the record was not public before.
26. It needs the right to `<collection>.publish`, and by the rules of `update` or `create` the right to each field whose value differs from the public one. So nobody publishes a price that they may not set.
27. If a public part was replaced after `base`, the answer is `data.version_conflict` with both versions, and nothing is published. `replaces`, with the public version that the caller has seen, says that the draft takes its place.
28. What is required, unique values, relations and restrictions are tested at this moment, like for every change. A relation to a page that is only a draft gives `data.not_found`.
29. `<collection>.discard` deletes a draft or the part of one language. A record that was never public is then gone.
30. Before and inside hooks run on `draft`, `publish` and `discard` like on each action. Change hooks run for `publish` alone, because only then a value of the record changes.
31. These actions and the right `<collection>.read_draft` exist only for a collection with `drafts`. A role that does not name them has none of them. So no role that is written today gets to see a draft.
32. Whoever asks for a draft without `<collection>.read_draft` gets `access.denied`, for each ID alike. With this right, but not for this draft (rule 42), it is `data.not_found`. In a language that they may not read, the part is missing. Saving into a draft or a part that is there and that they may not read gives `data.conflict`.
33. Nothing else ever reads drafts: no list, relation, count, export or condition. A record that is only a draft is `data.not_found` everywhere else.
34. `update` changes the public record at once, as in every collection. A draft stays as it is, and rule 27 finds the difference.
35. When a record is deleted, its draft goes into the trash with it, and comes back with it. Until then, `draft`, `publish` and `discard` give `data.not_found`, as for a record that is not there, `publish` also with `replaces`. If it is removed for good, so is the draft.

### Unique values

36. A `unique` field of a collection with `drafts` keeps its unique index for the public values. Beside it, each change that gives the field a value, in public or in a draft, takes a row in `sys_claim` for it, which names the record. A draft then also looks whether another public record has the value: one from before `drafts` was turned on has no row. The row is there as long as the record or its draft has the value. One whose record has it no longer counts as free, and is taken over. So publishing never fails on a value that was free when the draft was saved. One case is left: while servers of the release before `drafts` still run, they take no rows, so one of them can save a value that a draft has. Then publishing gives `data.conflict`. Two public records never have the same value.
37. If another record holds the value, the answer is `data.conflict` with the name of the field. It does not say whether that is a draft.
38. With `perLanguage`, a value is unique within its language.

### History

39. An entry of a public change has `language`, if it was in one. An entry of a part that the reader may not read is left out like a hidden field (RFC 25 rule 32).
40. Changes of drafts stand in `sys_draft_change`, in the form of `sys_change`, with the version of the draft. They have a question of their own. Rule 42 decides about it with the draft as it is now, and with the public record alone once the draft is gone. If neither is there, nobody gets them. A field that rule 43 leaves out today is left out of each entry, as in RFC 25 rule 32.

### Everybody else

41. A collection with neither gets the same statements as before, for reading and for saving. A test compares them as text, with and without such a collection in the same app.

### Who may read a draft

42. A draft is read with two rights together: `<collection>.read`, as for the page, and `<collection>.read_draft`. For each of the two, a grant and every restriction have to fit, and they are tested twice: on the public record, and on the record as it would be if the draft were public now. If the record was never public, only the second is tested. A value that is not there yet counts as empty (RFC 21 rule 13), so a restriction that needs a team refuses a draft without one.
43. A field of a draft is shown only if both rights cover it, in both of these tests. Otherwise it is left out, and the answer says so as for a page. This also holds in the answer to `draft`, and in `current` of an error.
44. `draft`, `publish` and `discard` need a draft that the caller may read. After `draft`, the caller must still be able to read it, or nothing is saved: `access.denied`. So a draft cannot move a page out of its writer's own sight. `update` can, if their role allows it.
45. When a draft begins, it copies fields that its writer may not read. The answer does not name their values. If a field differs from the public one when the draft is published, and the publisher may not read it, the answer is `access.denied`, also with `replaces`. So nobody puts an old price back without knowing it.

## Tables and types

For `page`, beside its table with the shared fields:

| Table                 | Key                          | Holds                                                                                      |
| --------------------- | ---------------------------- | ------------------------------------------------------------------------------------------ |
| `app_page`            | `workspace_id, id`           | As today. `edit_version` is that of the shared part                                        |
| `app_page_lang`       | `workspace_id, id, language` | Fields with `perLanguage`, `edit_version`                                                  |
| `app_page_draft`      | `workspace_id, id`           | `version`, `base`, `edit_version`, `has_shared`, who and when, shared fields, all optional |
| `app_page_draft_lang` | `workspace_id, id, language` | `base`, `edit_version`, fields with `perLanguage`, all optional                            |

The names go through RFC 17 rule 19 like all others. `app_page_lang` has a foreign key to `app_page` that deletes with it. The tables of drafts have no foreign key for a relation: rule 28 tests it.

```sql
CREATE TABLE "sys_language" (
  "workspace_id" uuid        NOT NULL,
  "language"     varchar(35) NOT NULL,
  "instead"      jsonb       NOT NULL, -- up to three tags, in their order
  PRIMARY KEY ("workspace_id", "language")
);
CREATE TABLE "sys_claim" (
  "workspace_id" uuid         NOT NULL,
  "field"        uuid         NOT NULL, -- the ID of the field
  "language"     varchar(35)  NOT NULL, -- '' without `perLanguage`
  "value"        varchar(512) NOT NULL,
  "record"       uuid         NOT NULL,
  PRIMARY KEY ("workspace_id", "field", "language", "value")
);
CREATE INDEX "sys_ix_claim" ON "sys_claim" ("workspace_id", "record");
```

A draft of a page locks the row of the page first, if there is one, and then its own. Publishing locks in the same order.

## Errors

| Code                    | When                     | What to do                                                                    |
| ----------------------- | ------------------------ | ----------------------------------------------------------------------------- |
| `schema.invalid_layers` | Rules 1 to 5             | Correct the schema file                                                       |
| `input.invalid`         | Rules 13, 15, 23         | See the field that it names                                                   |
| `access.denied`         | Rules 16, 26, 32, 44, 45 | Ask somebody with the right                                                   |
| `data.version_conflict` | Rules 9, 27              | Read again. For a draft: take the correction over, or publish with `replaces` |
| `data.conflict`         | Rules 32, 37             | Take another value, or ask who works on this language                         |
| `data.not_found`        | Rules 28, 32, 33, 35     | Publish the other page first                                                  |

## Security and tenancy

- **A draft is not to be noticed** without the right to read it: not by a version (12), a time, a list (33) or the history (40). One thing tells: an address that is taken (37). S-026 allows that.
- **A draft shows nothing of a page that is hidden from its reader,** no record and no field (42, 43). Each restriction on `<collection>.read` holds for the draft too, without being written again.
- **A page that moves in a draft,** from Red to Blue: only somebody who may read it in both teams sees the draft (42).
- **A role that exists opens nothing new** (31).
- **Publishing gives no right** that `update` would not give (26).
- **Two at the same time:** both lock the page first. Two who publish one draft: the second finds none, and gets `data.version_conflict`.
- **Workspaces:** each new table begins with `workspace_id`, and RFC 16 rule 52 holds for them.

## What we did not choose, and why

- **A version for each language outside.** S-044.3 asks that translators do not wait for each other. Rule 9 gives them that. With several numbers, `ETag`, `If-Match`, each action and each client would have to know languages.
- **One row for each language with all fields.** Shared values such as a price would then stand several times and could differ (DAT-22).
- **Drafts as rows of the same table.** Every question about `page` would have to leave them out, and one that forgets it shows them.
- **A draft that holds only what differs.** Then "empty" and "not changed" need a mark in each field.
- **`draft: true` as an input of `update`.** With actions of their own, a role says who may write drafts and who may publish without any new word.

## How to test it

On both databases.

| Rule     | What is tried                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 7 to 12  | The example. German and French saved at the same moment, 100 times: both are there. A price and a German text in one change, with a number that is old for one of the two. A draft saved ten times: the page has the same version, time and history                                                                                                                                                                                                                                                                                            |
| 13 to 20 | Each criterion of S-044.1 for one record. The order changed in one process and read in another. A language taken out and added again                                                                                                                                                                                                                                                                                                                                                                                                           |
| 21 to 35 | Each criterion of S-026.1 without sets. Killed in the middle of `publish`: all or nothing. A public correction after `base`. A price in the draft that the publisher may not set. A page deleted and restored with its draft. A draft with a price, German and French: German alone, the price alone, and German of a page that was never public                                                                                                                                                                                               |
| 31 to 33 | Generated: with roles without `read_draft`, every answer of the app is the same with drafts and without them, but for rule 37                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 42 to 45 | The restriction "only your own team", and `read_draft` in every role: a draft of Red is `data.not_found` for Ana in Blue, also when it moves the page to Blue. A price that she may not read is missing in the draft, in its history and in each error. A new draft without a team. The public price rises after the draft began, and somebody who may not read it publishes with `replaces`: `access.denied`, and the new price stays. Generated: whoever has both rights learns no public value from a draft that they cannot read in public |
| 36 to 38 | Two save one address at once, one public and one as a draft. An address that only the public page still has, and one that only the draft has. `drafts` turned on with 1,000 pages there: a draft and a new page with the address of an old one are refused. The older release saves, changes and deletes meanwhile: never two public pages with one address, and an address that it gave up is free                                                                                                                                            |
| 41       | The text of all statements for `ticket`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

Nothing of this has been tried.

## What this changes in other RFCs

- **RFC 13, 17, 19:** the words of rules 1 and 2, the tables, and the step for `drafts`.
- **RFC 14:** the actions of rules 20, 22, 24 and 29, and the input `language`.
- **RFC 22:** `<collection>.read_draft` is a right.
- **RFC 24 rule 12:** rule 9 for collections with languages.
- **RFC 25:** rules 35, 39 and 40.
- **RFC 27, 37:** `language` and `only` for one record.
- **S-020:** the words of rules 1 and 2.

## Not decided here

- **Lists, filters, sorting and search in a language** (S-044.2). The first way was right and too slow in a test. A second one has a test that was not run yet. Until then, a list of such a collection has the shared fields, and filters and sorts by them.
- **Change sets** (S-026.2 to S-026.4): seeing, publishing and taking back many pages. Their test is still to be run (DAT-23).
- Taking a page offline. Until then, deleting it does that.
- Rights for one language or for drafts of one's own (S-062), a second person who agrees, and a time for publishing.
- Links to several records and files in a draft: with the designs that bring them.
- Turning languages on for a collection with records.

## Changes

- 2026-12-26, status: nobody builds this as it stands. Drafts and languages come after version 1, as plugins (EVO-15). The rules stay as they are, as the base for the new design.
- 2026-12-23, rule 35: what `publish` gives for a deleted record. It could be read as a conflict too, and there is no second version to compare.
