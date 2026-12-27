# RFC 80: Rows that belong to a record

Status: accepted

Stories: S-068.1, without `restrict`, `unlink` and `cascade` for several targets. The criteria for the rest come with the specs of the same change

Decisions used: DAT-06, AUT-02 (Agreed); DAT-17, DAT-18, EVO-15 (Recommended)

Decisions added or changed: none

## Summary

A draft belongs to its page, and a comment to what it is about. Such a row makes no sense without its record, and the record can be of several collections. `"onDelete": "follow"` says so: **the row is there exactly as long as its record is there.** Deleting a page touches none of its rows, so 100,000 comments keep nobody from it. If the page is restored, all of them are there again. Before it is gone for good, its rows are removed, also those of a plugin that is off.

## Example

In a plugin for drafts, `schema/draft.json`, with a stand-in of RFC 78. An app writes a list there, such as `["page", "post"]`:

```json
{
  "format": 1,
  "id": "col_draft",
  "name": "drafts.draft",
  "plural": "drafts",
  "scope": "workspace",
  "fields": [
    {
      "id": "fld_of",
      "name": "of",
      "type": "relation",
      "target": "@pages",
      "onDelete": "follow",
      "required": true,
      "unique": true,
      "personal": false
    },
    { "id": "fld_title", "name": "title", "type": "string", "personal": true }
  ]
}
```

```ts
const drafts = data["drafts.draft"];
await drafts.create({ of: { in: "page", id: page.id }, title: "Winter sale" });
const draft = await drafts.findOne({ of: { in: "page", id: page.id } });
draft.of; // { in: "page", id: "0197…" }
```

| What happens                                   | The draft                                                         |
| ---------------------------------------------- | ----------------------------------------------------------------- |
| Somebody deletes the page                      | It is not there for anybody any more. Nothing was written to it   |
| Somebody restores the page                     | It is there again, as it was                                      |
| The page has been in the trash for 30 days     | It is removed, and then the page                                  |
| The plugin is off, and the page goes meanwhile | The same. When the plugin comes back, there is nothing left of it |

In NestJS with an ORM, somebody writes two columns, such as `subject_type` and `subject_id`. No key protects them, so the rows of a page that is gone stay behind.

## Rules

### What a schema file says

1. A relation can have `"onDelete": "follow"`. Its `target` is then a list of 1 to 20 collections, or a stand-in for that many. It is `required`, has no `many`, and may be `unique`: one row for each record.
2. Only one relation of a collection can have `follow`. Each other one has `"onDelete": "loose"` (rule 8), or points to a `global` collection. Anything else gives `schema.invalid_value`: a row belongs to one record alone, goes with nothing else, and keeps nothing else from being deleted, which matters most while nobody can see it.
3. A target is a collection of the app or of an enabled plugin with the scope `workspace`. It is not the collection itself, and none that has such a relation. Otherwise it is `schema.invalid_target`.
4. Several targets with another `onDelete` give `schema.invalid_value`: that is not built yet.
5. No other collection points to one with `follow`, and no stored total counts it: `schema.invalid_target`. Its rows appear and vanish without an entry, and nobody would hear of that. The price: nobody can add likes, files or reports to the comments of a plugin. It can be allowed later without breaking anything.
6. A relation to the collection itself is allowed with `loose`, such as from an answer to the comment above it. Both rows have to belong to the same record. Otherwise it is `input.invalid`, and for one that the asker may not see `data.not_found`, as always.
7. `target` is one more place for a stand-in for collections (RFC 78 rule 3), and `rows` one more word for `asks` and `may`: rows of the plugin belong to these records. It never keeps anybody from deleting a record.

### Loose links

8. A relation with `loose` is only possible in a collection with `follow`. It is not `required`, and has one target and no `many`. **Deleting or restoring its target writes nothing to the rows,** however many they are. It does not count for the 500, needs no right, and gives no entry.
9. While the target is not there, the value is `{ "unavailable": true }`, the same as for a hidden one. If the target is restored, the link is there again.
10. Making such a link looks the target up and locks its row in `sys_record`, as rule 22 says for the record.
11. Before the target leaves the trash for good, the links to it are emptied, at most 1,000 in one transaction, without a version and an entry. Rules 29, 31, 33 and 34 hold for that as they do for rows. If a row is restored whose target is gone by then, the link is empty.
12. No grant and no restriction can ask about a loose link, from either side and also in an attribute: `access.invalid_rule`. Emptying one could otherwise open a row to others, with nobody having changed it. One question is allowed: whether a link to `core.member` is whoever asks, as in `record.reviewer.eq(principal.member)`, and never turned around. An empty link then only closes.
13. **A loose link can point to `core.member`,** such as the reviewer of a draft. A member is looked up in `sys_member`, and has no trash. One who is suspended is still there. Nobody can remove a member yet (RFC 50). The design for that empties these links by rule 11 before the row of the member goes, and counts none of them.

### The value

14. The value is `{ in, id }`, with the name of the collection and the ID, in code and over REST, also with one target. The model marks the relation by its list of targets.
15. A wrong form, and an `in` that is no target, is `input.invalid`. An ID that `in` does not have, one in the trash and a hidden one give `data.not_found`.
16. It cannot be changed. Another value is `input.invalid`.
17. `where` takes the value, a list of up to 100 with `oneOf`, or `{ in: "page" }` alone for all of one kind. Over REST, that is `filter[of][in]=page&filter[of][id]=…`. No condition goes further, into the fields of the record.
18. `include: { of: true }` gives the record under `of`, with `in` beside its fields, cut down by the rights of whoever asks. It has no `select`, because each kind has other fields.

### When a row is there

19. A row is there if its record is. While the record is in the trash or gone, the row is in no list, count or search, reading it gives `data.not_found`, and so do each change and restoring one that somebody had deleted by itself.
20. The same holds while the collection of the record is not among the targets, because the app took its name out. If it is named again, the rows are there again. So taking it out loses nothing, and needs no yes.
21. Deleting and restoring a record writes nothing to its rows. They do not count for the 500 of a deletion (RFC 25 rule 5), need no right, set off no hook, give no event and get no entry in the history.
22. Making a row reads the row of its record in `sys_record` with a shared lock. If somebody deletes the record at that moment, one of the two waits, and then the row is not made: `data.not_found`.
23. A `unique` value of a row that is not there stays taken, as with a hidden record. Whoever wants it gets `data.conflict`.

### Who sees it

24. **A member, a token and an agent see a row only if they may read its record,** beside the right to the row itself. No role has to say that. It holds for reading, counting, changing, deleting and live updates.
25. The role of the plugin that owns the collection sees all rows whose record is there, also if the app hides that record with a restriction. Otherwise the plugin could not look after its own rows. For this role, the value is always the whole `{ in, id }`, because it needs both to ask, and `include` goes by its rights as everywhere. Before it shows one, it asks what the person may see (RFC 79).
26. Any other role, such as that of an app in `runsAs`, sees a row if it may read the record.

27. **Whoever listens to events of such a collection, or asks `whereIs` about it, has to be allowed to read all of each target as well,** by RFC 43 rules 101 and 116. Otherwise another plugin would hear of comments on pages that it may not read. The role of rule 25 needs that for no target.
28. For `whereIs`, a row that is not there because of its record (rules 19 and 20) is in the `"trash"`: it can come back. It is `"gone"` once it was removed. As there is no event for that, whoever keeps copies of such rows finds it out by asking.

### Before the record is gone for good

29. Before a deletion leaves the trash (RFC 25 rule 44), the rows of its records are removed, at most 1,000 in one transaction. They are found by the ID alone, in each collection that has a relation with `follow`, whatever its targets are now. So also the drafts of a collection that the app has taken out go with their records. No new one can come meanwhile (rule 22). Links among them need no order, because the database has no key for them. Only when none is left does the record go.
30. A row that somebody had deleted by itself lies in the trash. It gets there in no other way (rule 2), and that was before its record was deleted (rule 19). So it is due earlier, and it goes and gives its `gone` like every other. A record leaves the trash only when no older deletion of its workspace is left that has rows with `follow`. So no copy of a row outlives its record.
31. So a server that dies in between leaves nothing behind: the record is still in the trash, and the next night goes on.
32. A removed row is removed for good at once. Its row in `sys_record` gets the state `gone` and the time, and its history goes with its months (RFC 63). It gives no `gone` event. Whoever listens hears that of the record.
33. This is done by the last finished migration, which also has the collections of plugins that are off (RFC 18 rule 5). A process whose release does not know that migration does not empty the trash, and leaves it to a newer one. If there is none for 3 days, `database.old_trash_kept` says so.
34. `forget` (RFC 25 rule 46) first removes the rows of the records that it forgets, in the same way. The plan that asks for the yes names the collections of plugins that lose rows by it.

## Tables and types

The relation is one column, `of_id uuid NOT NULL`, with an index on `workspace_id, of_id`, unique if the field is. A loose link is a column with an index too. Neither has a foreign key: the collection stands in `sys_record`, and an ID is there only once in a workspace (RFC 24 rule 27). Each statement that reads rows joins `sys_record` by its key and asks for the state `live` and the collection.

```ts
/** The value of such a relation, for each collection that the app names. */
export type RecordOf<Names extends string> = { readonly in: Names; readonly id: string };
```

## Errors

None is new. `schema.invalid_target` and `schema.invalid_value` say which rule it was.

## Security and tenancy

- **A comment on a hidden page is hidden** without a rule in any role (rule 24). A forgotten one is the usual way in which such a plugin would leak.
- **What stays visible:** a member who may read a row sees that its record is there. By rule 24 they may read that too.
- **Personal data** in a row goes when its record goes, whether or not the plugin is on, and without its code.
- **Nobody can block a deletion** by writing many rows: neither that of the record, nor that of a row with many answers, nor that of something else to which they point.
- **Workspaces:** each statement names the workspace, for the rows and for `sys_record`.

## What we did not choose, and why

| Alternative                               | Why not                                                                                                                                 |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `cascade` for several targets             | Each row counts for the 500 of a deletion. A stranger with 500 comments could keep a page from being deleted                            |
| `unlink` for the other relations          | Each emptied link counts for the 500 as well. So 501 answers would keep an insult from being deleted                                    |
| `cascade` from a second record            | A translation that belongs to its page and its language. If both are deleted, it can come back with the language after its page is gone |
| The event `gone`, and a job of the plugin | It can be missed while the plugin is off, and a plugin may not hear of a collection with a restriction (RFC 43)                         |
| A column for the collection beside the ID | It could say something else than `sys_record`. Reading would be faster only for a list of one kind                                      |
| A table for each target                   | A foreign key would hold. But a list of all comments is then a union of up to 20 tables, and each new name is a new table               |
| Leaving the right to the roles of the app | Each app would have to write "only if they may read the page", for collections that the plugin brings                                   |

## How to test it

- **(S)** For each kind of asker and each target, with random restrictions: a row is seen exactly if the record is read.
- A page with 5,000 rows is deleted, restored, deleted and cleared from the trash, on both databases. The server is killed in between, and the plugin is off the second time.
- A row is made while its record is deleted, 1,000 times: none is left without its record.
- **(S)** The app takes `post` out of the list, and a post is deleted and cleared from the trash: its drafts are gone from the table.
- **(S)** 1,500 comments on pages in the trash name one product, and 1,500 answer one comment: the product and the comment are deleted at once, restored with all links, and cleared from the trash.
- A draft names a member as its reviewer, who is then suspended: the link stays. **(S)** A role that shows only the drafts of which one is the reviewer.
- A comment answers one on another page: refused. A page goes with 1,500 comments that answer each other, on both databases.
- An older release runs beside a newer one that has added such a collection: the older one clears nothing.
- **Before the first release:** a list of 50 among a million rows with 1, 5 and 20 targets, for a member with a restriction on each. If 20 are too slow, the number in rule 1 goes down.
