# RFC 25: Deleting, restoring and history

Status: accepted

Stories: S-049.3 to S-049.5, and S-025.3 for deleting

Decisions used: DAT-13, DAT-17, DAT-18, DAT-24, DAT-29, DAT-47, TRU-08

Decisions added or changed: none. It changes RFC 19, 22 and 24, as listed under "Changes to other RFCs"

## Summary

Deleting moves a record, and all that goes along with it, out of its table into the trash. So no list, count or unique value has to know of deleted records. Restoring brings back what one deletion took, and nothing else.

The history is read by today's rules, field by field. Old values of a field can be removed for good, without breaking the proof of what stays.

## Example

Ticket 1041 belongs to team Blue. It has two messages and three tasks, and one of the tasks was deleted last week.

- Ana deletes the ticket. The ticket, both messages and two tasks go to the trash, as one deletion. The history of each has an entry with Ana and `ticket.delete`.
- Somebody deletes team Blue. Two other tickets lose their team. The one in the trash keeps it.
- Tom restores the ticket. It comes back with its messages and two tasks. It was in team Blue, which is gone, and `team` may be empty. So it is empty now. The task of last week stays deleted.
- Then team Blue is restored. The two other tickets get it back. Ticket 1041 does not: that deletion did not take its team away.

A page that shows what happened to a ticket, in any code of the app that reads records:

```ts
const { entries, more, next } = await data.ticket.history(ticket);
// { at: "2026-08-09T08:00:00.000Z", version: 7, kind: "update", action: "ticket.close", by: { kind: "member", member: "019b…" },
//   cause: "request", kept: true, fields: [{ field: "status", old: "open", new: "closed" }] }
const older = more ? await data.ticket.history(ticket, { before: next }) : undefined;
```

## Rules

### What a deletion takes along

1. The model says which relations point to a collection. For each record that is deleted, its `onDelete` decides about the records that point to it:

   | `onDelete` | What happens to them                                                     |
   | ---------- | ------------------------------------------------------------------------ |
   | `restrict` | The deletion fails with `data.in_use`, which names their collection only |
   | `cascade`  | They are deleted too, and this table counts for them as well             |
   | `unlink`   | Their relation is emptied                                                |

2. A record that is deleted by the same deletion holds nothing back, and is not unlinked.
3. `data` locks the record first, then finds what points to it, locks that, and so on. The records of one round are locked as in RFC 24 rule 2.
4. If the database refuses to remove a record because something points to it, somebody added that in between. Then the action is tried again (`tryAgain` of RFC 24). If this release does not know the relation that points to it (`database.reference` without `keyOf`, RFC 16 rule 45), trying again does not help: the answer is `migration.release_too_old`, and a server of the newer release can delete the record.
5. All records that are deleted or unlinked count towards the 500 of RFC 24 rule 44. The search stops at the 501st. Links of fields with several have a limit of their own (RFC 67 rule 40).
6. If one of the deleted records is locked by its state, the deletion fails with `data.locked`, which names the collection. A record that only loses its link may be locked.
7. Deleting needs no version. One that is sent counts (RFC 24 rule 12).
   - **In code, what this action has read counts too.** If any part of it got the record from `get`, `find`, `findOne` or `each`, and somebody else changed it since that part read it last, the answer is `data.version_conflict`, and nothing is deleted. A part is the code of the action, of one that it calls, or of a hook inside the transaction. So it does not matter which of them read and which deletes, also with `ctx.run("invoice.delete", { id })`. A record that came along with `include` counts as read.
   - **Changes that the action itself made do not count.** Neither does a record that no part has read: it is deleted as it is.
   - **Two ways to decide are not covered.** `exists`, `count` and `sum` name no record. And what a before hook read, it read before the transaction, so it is not of this action. The one of an action that this one calls runs inside, so what it read counts. Whoever decides by one of these reads the record again with `get` and `lock: true`. The guide says so. The `load` of a route with `writes` runs inside the transaction, so what it read counts.
   - The case: code goes through all old drafts with `each` and deletes them. `each` has read 200 at once, and while the loop is at the 20th, somebody sends the 150th. Without this rule the sent invoice would be gone, and nobody would have made a mistake that they could see.

8. A record of an append-only collection goes along with `cascade`. By itself, it gives `data.append_only`.

   A plugin's collection may keep a record of another owner from being deleted only with the app's yes (RFC 13 rule 90). So `restrict` never surprises an app, and `data.in_use` names such a collection with its plugin, as in `csat.survey`.

### Rights to delete

9. The right to delete the record itself is decided as in RFC 24 rule 5.
10. For each collection that `cascade` can reach, each bearer needs a grant to delete there, whatever its condition. That is asked for every deletion, also when nothing goes along. Without it, the answer is `access.denied`, which names the collection.
11. Rule 10 does not ask for a collection that is append-only, that belongs to a plugin, or that the running action names under `writes` as a whole. Only what an author wrote there counts, for an action from code or a route. `employee.delete` itself names nothing, although the catalog says that it writes `employee`.
12. The restrictions on deleting are tested for each record that goes along. One that is not met gives `access.restricted`, which names the collection and no record.
13. If a condition of any grant or restriction uses a relation with `unlink` to this collection, or to one that `cascade` can reach from it, each bearer needs the right to read every record that has this relation, and to change this field on every one. Without it, the answer is `access.denied`, which names the collection and the field, also when nothing points to the record. The same holds for each link that really comes back by restoring, whatever its `onDelete` says today.
    The same is asked for records that go along with `cascade`, if a condition uses them from the other side, such as `hold.contract` for "no hold is active": each bearer needs the right to read and to delete every record of that collection. Otherwise deleting a case takes its hold along and opens a contract that the hold kept closed.
14. Rule 13 does not ask if the running action names the field, or its collection as a whole, under `writes`, as in rule 11. So it also asks where a collection points to itself: whoever deletes an employee empties `employee.manager` of others, and a condition on that field could open them.
15. Rules 10, 13 and the test of the record come before anything that depends on other records. So `data.in_use` never reaches somebody who may not delete.

### The trash

16. Each deleted record gives one row in `sys_trash`, with all its values, and leaves its table. Its row in `sys_record` gets the state `deleted`. For that, `data` reads every column of the row, also one that no field of the model has: a newer release may have added it (S-027.2). `whole` gives them (RFC 16 rule 71). If such a column has a value, it goes into `columns`, by its name and as `others` has it. So nothing is lost when an older release deletes.
17. `deletion` is the ID of the commit. `along_with` is the record that took it along, and is empty for the one that somebody deleted. If two could have, it is the first by collection and ID of those that were taken along in the round before (rule 3). So the way from each record leads up to the one that somebody deleted, also in a circle.
18. Each link that was emptied gives one row in `sys_trash_link`: the record that lost it, the field, the target, and the version after that.
19. The history has an entry of the kind `delete` for each deleted record, and one of the kind `update` for each that lost a link. Both raise the version. The first has no values: they are in the trash, with the version after the deletion.
20. Records leave their tables in such an order that none is removed while another one points to it. In a circle, a relation that may be empty is emptied first, without an entry. The trash has its value. They come back in the opposite order. In a circle, such a relation is empty at first and is filled once its target is there, also without an entry.
    - **A record that points to itself is a circle of one.** MariaDB does not delete a row that its own foreign key points to, and PostgreSQL does. So the link is emptied first on both.
    - **A circle in which no relation may be empty is refused** with `data.in_use`, which names the collection of the first of these records by collection and ID, before anything is written. That holds for a circle of one as well. Whoever wants to delete them lets one of them point to a record outside of the circle first. Such a circle is rare. Several records get into one only when a relation is made `required` later, because each needs one that is there already. One record alone can be created so, with an ID of its own that it also names in the relation.

### Restoring

21. Restoring locks the row in `sys_record`. If its state is not `deleted`, or the deletion is older than 30 days, the answer is `data.not_found`. The app dates a deletion, and compares with its own clock too.
22. The rule for reading and that for `restore` are tested on the last values, as they stand in the trash. What a condition asks about a target that is gone does not fit, and neither does its opposite. Nothing points to a record in the trash, so a right that depends on such a record does not fit either. If the first does not fit, it is `data.not_found`, otherwise `access.denied`. This comes before every other answer about the record, also before `migration.release_too_old` and `migration.unknown_state`: these would tell that it exists. A row that this release cannot read shows itself only to somebody whose right to read has no condition. Then both are tested on the values with which the record comes back (rules 26 and 27), and one that does not fit gives `access.denied`.

    If a field comes back with another value than it had in the trash, and a condition uses it (`uses`), each bearer needs what rule 13 asks for: the right to read every record of this collection, and to change this field on every one. Without it, the answer is `access.denied`. That holds for an emptied link, for a default and for a value of a migration alike. A state cannot be changed by `update`, so if a rule uses a new state field, only an action that names it under `writes` restores such a record. The answer names the field only if each bearer may read it on this record. So nobody opens a record to more people by restoring it, unless they could do so by changing it. This holds for each record that comes back.
23. What comes back is this record, and each one of the same deletion that it took along, directly or through others. Rules 10 to 12 hold for them, and rules 13 and 14 for the links, with `restore` in place of `delete`. The collections of today count, and those of the records that are found. If a release has changed `onDelete` in between, a refusal can therefore tell that something of a collection went along. It comes before every other answer about these records.
24. Each comes back with its ID, its values, its number and its state. Its version is one higher than in the trash, and `edit_version` is the same number. So no old copy fits. `updatedAt` and `updatedBy` stay as they were, and the history says who restored it. A state that the model does not have gives `migration.unknown_state`, as in RFC 24 rule 18.
25. A link from `sys_trash_link` comes back if its record is not deleted, no entry of its history since then names this field, and the field has no mark (rule 36) from then or later. That raises the version and `edit_version` of that record, also if it is locked.
26. If a relation of a record that comes back points to one that is gone, it is emptied, and the entry of rule 28 names it. If it is required, the answer is `data.conflict`, which names the field. A unique value that is taken gives the same. A thing that somebody else has by now gives `allocation.taken` (RFC 40 rule 23).
27. The record may be older than the model, or newer. Each value in `values` and `columns` goes to the field that it belongs to, one in `columns` through `fromOther` (RFC 16 rule 72). If the model has no such field, the migrations of this release say what became of it. If they removed it, the value is left out. If they do not know it, it comes from a newer release, and restoring fails with `migration.release_too_old`: nothing is changed, and a server of that release can do it. A new field gets its default or the value with which its migration filled the others. A required one without either gives `data.conflict`, which names it.
    - **Empty stays empty:** a field that was there and had no value gets no default. If it became required since then, it gets the value of that migration. An older server leaves no mark for an empty value in a column that it does not know, so such a field counts as new.
    - **A new field that a plugin added** stays empty, as in every other record from before (RFC 49 rule 34).
    - **A value that rules of today would refuse,** such as a text over a `max` that is smaller now, comes back as it was. The records that stayed have theirs too.
    - **The entry of rule 28** names each field that got a value, with `null` as the old one.
    - **A record that went along, and whose collection is not there any more,** gives `migration.release_too_old`. The text says that the collection was removed or that its plugin is not enabled.
28. The history has an entry of the kind `restore` for each record that comes back, and one of the kind `update` for each link. The rows in the trash go.

### Reading the history

29. `history` gives the entries of one record, by its collection and its ID, the newest first, at most 100 at a time, and says whether there are more. It needs the right to read the record, and is decided by today's rules. It is no action. Code has it by rule 47. From outside, whoever takes the question, such as the RFC on REST, calls it with the principals that `principalsOf` gives for the asker (RFC 23). Entries about roles and tokens in the history of a member are shown only to those whom RFC 38 rule 23 and RFC 39 rule 36 name.
30. For a deleted record, the rule for reading is tested on its last values in the trash. If these are gone, only somebody may read it who may read every record of the collection: with a grant without a condition, and with no restriction on reading there (`wholly`). A row in the trash that a newer release wrote in a form that this one does not know counts as gone.
31. An entry has the time, the version, the kind, the action, who made it, the way it came (`cause` of `sys_commit`), the action that caused it, and the changed fields with old and new value. The fields come in the order of the schema file. More parts can come later, so a program passes over one that it does not know.
32. A field that each bearer may not read today is left out, with its name. An entry of the kind `update` without any field left is left out.
33. An old or new target of a relation that the reader may not read, or that is gone, shows as unavailable. It does not say which of the two.
34. If the values are not kept any more, the entry has the names of the fields and `kept: false`. Rule 32 comes first, so the name of a hidden field is not there either.
35. For fields that the model does not have, the entry has `other: true`, once, without a name or a value. Then rule 32 does not leave it out. Either the field was removed, or a newer release has it, and nobody here knows who may see it (S-027.2). An entry in a higher form than this release knows (RFC 24 rule 58) shows its time, version, kind, action, author and cause, and `other: true` for the rest.

### The history in code, and page by page

47. All code that reads records has it, as `data.<collection>.history(id, { before, limit })`: actions, routes, jobs, services and hooks, of the app and of plugins. It counts for the same bearers as `get` in this place, and fails as `get` does. It locks nothing.
48. **A right to read under a condition opens the record as it is now, and not what it was before.** Whoever may read a record may read its history if the rule of `pastOf` ([RFC 22](./0022-access-rules.md) rule 50) fits it too: by a grant without a condition, or by one that says `history: true`. Otherwise the call fails with `access.denied`. So nobody finds a sentence that was taken out of a draft before it was published, unless the author of the app has opened it.
49. A field is shown only if a grant of rule 48 covers it, by which this record fits. Any other counts as hidden (rule 32), also if the reader may read its value of now.
50. The entry of a new record of an append-only collection takes its new values from the record itself, or from the trash (RFC 24 rule 40). They have no end by rule 53: they are the values of now. Once a deleted record is gone from the trash too, this entry has the names of the fields and `kept: false`.
51. `more` is true if an older entry follows that this reader can be shown. An entry that rule 32 leaves out, or that RFC 38 or 39 keeps from them, does not count.
52. One call looks at 1,000 entries at most. If an older entry is left after these, `more` is true, whether or not this reader can be shown it. If none is left, `more` is false. The page can have fewer entries than asked for, or none.
53. No reading gives an entry that is older than `keepHistory`, or a value from an entry that is older than `keepValues` ([RFC 63](./0063-tables-that-can-grow.md)), also while the database still has them. Until these settings are there, it is 400 and 90 days.
54. `next` is there when `more` is true. As `before`, it gives what follows. It is the version of the last entry in the page, or with rule 52 of the last one that was looked at.
55. `before` is a whole number from 1, and `limit` one from 1 to 100. Anything else gives `input.invalid`. Both may be missing or `undefined`.
56. `kept` is about the entry as this reader gets it. It is false if a field that is named there has lost its values. This field then has neither `old` nor `new`, and the others keep theirs. A hidden field never makes it false, and neither does one behind `other: true`.
57. `by` names who made the entry, and never holds the asker as it is stored: a token has `token` and `member`, without its scope and its secret, and a system role has no name. `action` and `causedBy.action` are named also to somebody who may not run them: the names of actions are no secret (RFC 37 rule 27).
58. `core.roles` and `core.tokens` never give `other: true`. Somebody to whom RFC 38 rule 23 or RFC 39 rule 36 does not show such an entry learns nothing of it.
59. In an action, `history` has what was saved before it. What this action has changed so far is not there yet.
60. A condition in a grant with `history: true` is tested on the record as it is now, also for an entry from a time when the record was different. Then whoever may read a ticket of team Blue also reads what happened to it in team Red. The guide on access says so.
61. For a deleted record, rules 48, 49 and 60 are tested on its last values. If these are gone, a field is shown only to somebody who may read it on every record of the collection (`wholly` with this field). `history: true` is not enough then.

### Removing old values for good

36. `removeValues` takes one record and fields of it. It locks the record as a change does, or its row in `sys_record` if it is deleted. In `sys_record` it notes for each field the version of now: the **mark**. From then on, no reading gives an old or new value of the field from an entry up to the mark.
37. Then it removes these values from `sys_change_values`, `sys_change_large` and `sys_trash`, there also from `columns`, and the rows of these fields from `sys_trash_link`, at most 1,000 rows in each transaction. The entries in `sys_change` stay. When it has returned, the values are gone from these four tables.
38. If it is stopped, the mark stands. Calling it again does the rest. If an entry of the record has a higher form than this release knows, it fails with `migration.release_too_old` before it writes anything: a value could stay behind.
39. The first change of the field after the mark leaves out the old value, and notes beside the mark that this is done. So a change that waited for the lock brings no old value back. For that, `data` reads the marks together with the record (RFC 24 rule 3).
40. The current value of a record that is not deleted stays: whoever wants it gone changes it before. A record of an append-only collection cannot be changed, so there the current value goes too, as in rule 41 (S-016.4).
41. In the trash, the value goes too. The field stays there with `null`. So rule 27 does not take it for a new one, and it is empty after restoring, also if it has a default. A required `string` or `text` that is not unique becomes `-`. Any other required field makes rule 27 hold when somebody restores the record. In an append-only collection there is no restoring to wait for: naming such a field gives `input.invalid`, before anything is removed.
42. It writes an entry of the kind `remove`, which names no field and no value, and raises `version` alone. Neither a lock nor append-only stops it. The row of the record in `sys_made` goes.
43. `removeValues` asks for no right. It is no part of `ctx`, and no action offers it yet: who may ask for it comes with TRU-08.

### What runs out

44. **The trash empties itself each night** ([RFC 63](./0063-tables-that-can-grow.md)), in every running app, also in one without jobs, and for each company, also a suspended one. What was deleted more than 30 days and one hour ago goes, by the clock of the database. The hour is for a server whose clock is late: rule 21 refuses a restore after 30 days, so nobody ever sees a deletion of which a part is gone. Rows of `sys_made` go after the same time. No transaction changes more than 1,000 rows. First the links of a deletion go, and then all of its records at once, 500 at most. Each step locks their rows in `sys_record`, as a restore does, and reads the trash again after that. If somebody holds one of these rows, the whole deletion waits for the next night. Nothing in a row of the trash is read, so its `form` does not matter. Old values and old entries of the history go with their month.
45. When a record leaves the trash that way, its state in `sys_record` becomes `gone`. When its last entry has gone too, the row is removed.
46. `forget` of RFC 19 removes the rows of the collection from `sys_made`, and a field from `sys_change_values`, `sys_change_large`, `sys_trash` with its `columns`, and `sys_trash_link`, for one workspace, in the same small steps. For a collection it removes all of it, also the links that point to it, and the state of its records becomes `gone`.

## Tables and types

On PostgreSQL. MariaDB has the types of RFC 17 rule 6, and the keys have names by RFC 17 rule 18.

```sql
CREATE TABLE "sys_trash" (
  "workspace_id" uuid                      NOT NULL,
  "record"       uuid                      NOT NULL,
  "collection"   varchar(190) COLLATE "C"  NOT NULL,
  "deletion"     uuid                      NOT NULL, -- the commit
  "along_with"   uuid,
  "at"           timestamptz(3)            NOT NULL,
  "version"      bigint                    NOT NULL,
  "values"       jsonb                     NOT NULL, -- by owner and ID, with those of the framework
  "columns"      jsonb,                              -- rule 16: by the name of the column
  "form"         bigint                    NOT NULL, -- RFC 24 rules 58 and 59: of `values` and `columns`
  PRIMARY KEY ("workspace_id", "record")
);
CREATE INDEX ON "sys_trash" ("workspace_id", "deletion", "record");
CREATE INDEX ON "sys_trash" ("workspace_id", "at", "record");

CREATE TABLE "sys_trash_link" (
  "workspace_id" uuid                      NOT NULL,
  "deletion"     uuid                      NOT NULL,
  "target"       uuid                      NOT NULL,
  "record"       uuid                      NOT NULL,
  "field"        varchar(190) COLLATE "C"  NOT NULL, -- owner and ID
  "version"      bigint                    NOT NULL,
  PRIMARY KEY ("workspace_id", "deletion", "target", "record", "field")
);
CREATE INDEX ON "sys_trash_link" ("workspace_id", "field", "record"); -- rules 37 and 46
```

`sys_record` gets one more column: `"marks" jsonb`, with a version for each field, and whether rule 39 is done. `kind` in `sys_change` can also be `remove`.

In `contracts`, `Collection` of RFC 24 gets:

```ts
delete(id: string, seen?: Seen): Promise<void>;
```

There is no `restore` in it: an action that restores calls `ticket.restore` (RFC 14 rule 68).

In `data`:

```ts
// In `contracts`, because code gets it too.
export interface HistoryEntry {
  readonly at: string;
  readonly version: number;
  readonly kind: "create" | "update" | "delete" | "restore" | "remove";
  readonly action: string; // or the hook
  readonly by?: Author; // rule 57. Absent: nobody asked (RFC 24 rule 34)
  readonly cause: "request" | "job" | "import" | "command" | "migration" | "sign_up"; // with "command": "command line, for Olga"
  readonly causedBy?: { readonly action: string; readonly by?: Author; readonly cause: HistoryEntry["cause"] };
  readonly other?: true; // rule 35
  readonly kept: boolean;
  readonly fields: readonly {
    readonly field: string; // its name, as `get` gives it
    readonly old?: Json | { readonly unavailable: true };
    readonly new?: Json | { readonly unavailable: true };
  }[];
}
export interface HistoryPage {
  readonly entries: readonly HistoryEntry[];
  readonly more: boolean;
  readonly next?: number; // rule 54
}
export type Author =
  | { readonly kind: "member"; readonly member: string }
  | { readonly kind: "token"; readonly token: string; readonly member: string }
  | { readonly kind: "agent"; readonly agents: readonly string[]; readonly member: string }
  | { readonly kind: "service"; readonly service: string; readonly token?: string }
  | { readonly kind: "system" };

// `ReadCollection` gets:
history(id: string, options?: { readonly before?: number | undefined; readonly limit?: number | undefined }): Promise<HistoryPage>;

export interface RecordStore {
  history(
    session: Session,
    ask: {
      readonly collection: Ref;
      readonly id: string;
      readonly bearers: readonly Principal[];
      readonly before?: number; // a version
      readonly limit?: number;
    },
  ): Promise<HistoryPage>;
  removeValues(what: {
    readonly workspaceId: string;
    readonly collection: Ref;
    readonly id: string;
    readonly fields: readonly Ref[];
    readonly by: Asker;
  }): Promise<void>;
}
```

These are added to `RecordStore` of RFC 24. `PartAccess` gets `restore(collection, id)`. Rules 37 and 46 need several transactions, so these functions open their own.

```
packages/core/data/src/
  delete/   reach.ts  delete-rights.ts  delete.ts  trash.ts
  restore/  restore.ts  links.ts  older-model.ts
  history/  read-history.ts  remove-values.ts  forget.ts
```

## Errors

| Code                        | When                                                              | What the caller can do                              |
| --------------------------- | ----------------------------------------------------------------- | --------------------------------------------------- |
| `data.in_use`               | Rules 1 and 20                                                    | Move or delete the records of that collection first |
| `data.conflict`             | Rules 26 and 27                                                   | Free the value, or restore the other record first   |
| `input.invalid`             | Rule 55                                                           | Correct the option                                  |
| `data.not_found`            | Rules 21, 22, 29 and 30                                           | Nothing: it is not there for them                   |
| `access.denied`             | Rules 10, 13, 22, 23 and 48                                       | Ask for the right to the named collection           |
| `access.restricted`         | Rule 12                                                           | Nothing: this record must stay                      |
| `migration.release_too_old` | Rules 4, 27 and 38, and a row in `sys_trash` with a higher `form` | Do it with the newer release                        |

`data.locked`, `data.append_only`, `data.version_conflict` and `data.too_many_records` are those of RFC 24. The codes of the database become those of RFC 23: `workspace.unavailable`, `system.busy`. So nobody gets an empty history when the database fails (S-052.2).

## Security and tenancy

- **What a deletion tells:** the rights to the collections that could go along are asked for every record (rules 10 and 13). So the answer does not tell whether anything pointed to it. `data.in_use` does tell it, as S-049 wants, and says neither which nor how many.
- **Losing a link can open a record** to those who may read tickets without a team. That is why rule 13 asks for more.
- **The history follows today's rules.** Who could read a field last month and may not now sees nothing of it, also not its name.
- **What a condition kept back stays back (rule 48).** A role may read an article once it is published, or a salary once it is final. What stood there before is for whoever may read without a condition. A role opens it with `history: true`, as for a ticket that moves from one team to another. Then somebody who may change the field of the condition can bring old values to light, and the author has to want that. An app can also show a part of the history by itself, in a route with a role of its own.
- **What a hidden change still tells:** the version and `updatedAt` rose, and `next` can name such a version after 1,000 entries (rule 52). The record itself shows as much.
- **The events in `sys_commit` hold no value** (RFC 24 rule 43), so rule 37 has nothing to do there. Nothing offers `removeValues` yet (rule 43).
- **Old values that are removed** can still be in backups, in files, in search and in saved answers: those of the last 24 hours, and those of each job that is still kept. S-049.5 leaves these out, and TRU-08 has to name them.
- **Two at once:** two that restore the same record wait at its row, and the second finds it restored. One that deletes and one that restores do the same.
- **A crash:** a deletion is one transaction. Rule 38 speaks of the rest.

## Changes to other RFCs

- **RFC 19:** `forget` also gets `workspaceId`. The run calls it for each workspace that has a row in `sys_record`.
- **RFC 9 and 13:** `mayHold` in `app.config.json`, and rule 90 of RFC 13.
- **RFC 22:** `Access` gets `uses(field: FieldRef): boolean`, which says whether a condition of any grant or restriction uses this field, also from another collection; and `wholly(principals, right, field?): boolean`, which says whether each of them has a grant without a condition for it that covers the field, and no restriction stands on it. Rules 13 and 30 use both.
- **RFC 24:** the additions above.
- 2026-12-26, rules 30 and 50, from building the history: a row in the trash that this release cannot read, and a new record whose values are gone.

## What we did not choose, and why

| Alternative                                                           | Why not                                                                                                                                                                               |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Showing the past to everybody who may read the record now             | Simpler, and every page "what happened here" works at once. But a condition such as "only when published" would give out the draft, and the author of the app would learn it too late |
| Testing a condition on the record as it was at the time of each entry | Exact. But the old values that this needs are gone after 90 days, or when somebody removed them. Then an entry would have to be hidden from everybody, or shown to too many           |
| An action or right of its own for the history                         | One more name in every role, also in those without a condition, where it says nothing new                                                                                             |
| A mark on the record in place of the trash                            | Restoring would be one step. But each query, count and unique index would have to know of it, and forgetting it once shows the deleted                                                |
| `ON DELETE CASCADE` in the database                                   | Faster. But then no right is tested, no restriction holds, and nothing stands in the history                                                                                          |
| Restoring everything that was ever under the ticket                   | Simpler to explain. But a task that somebody deleted on purpose would come back                                                                                                       |
| Refusing `restrict` from a plugin altogether                          | Simpler. But an app may want that no customer goes while the plugin for invoices still has one                                                                                        |
| Asking for rights only when something goes along                      | Fewer refusals. But the answer would tell whether a hidden task is there                                                                                                              |
| Removing old values in one transaction                                | A record with thousands of entries would be locked for seconds. The mark hides them at once                                                                                           |
| Removing the whole entry with the value                               | Simple. But S-049.5 wants to know that the name changed, by whom and when                                                                                                             |

## Left out

- Deleting more than 500 records, which needs jobs. Emptying the trash early.
- Files (S-058.5) and links to any record. Links of a relation with `many` are in [RFC 67](./0067-fields-with-several-links.md).
- Refusing to remove a field that a total adds up (S-016.4): the RFC on totals.
- Merging. Deleting a survivor (S-068) comes with it.
- Other times than those of rule 44, which an app may want to set (S-049).
- Who may ask for `removeValues`: TRU-08. It also has to settle a field that a condition uses: a deleted ticket without its team could be read by those who may read tickets without one.
- Showing the trash as a list: the RFC on finding records.

## How to test it

On both databases.

Rules 16, 24, 27, 35 and 38 with two releases, of which only the newer one has the field `dueAt` and the state `parked`: deleted by each, restored by each. The same with a field that the newer one removed. The history with such a field, alone and beside a hidden one. An entry and a row of the trash with `form` 2.

| Rules    | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 7        | In code, each time with a change by somebody else in between: read with `get` and with `each`, and read in the action that calls the one that deletes: refused. A change of the action itself, and a record that nobody read: deleted                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 1 to 8   | Generated models with all three kinds of `onDelete`, also in a circle and to themselves: the result equals one that is worked out by hand from the relations. A task is added while the ticket is deleted, 200 times. 501 records                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 9 to 15  | For each rule: with and without the right, with and without something that points there: the same answer. An action of the app that names `task` under `writes`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 16 to 20 | After a deletion, every value can be found in the trash. A list, a count and the unique value know nothing of it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 13, 22   | A customer takes its team along, and a condition uses `ticket.team`: refused without the right to all tickets. A contract is closed by an active hold that goes along with a case: refused without the right to delete every hold. Ticket 1041 comes back without its team: Tom may only with that right, and the same with a new field that a condition uses                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 21 to 28 | The example above, step by step. Delete and restore a generated tree: all is as before but the versions. The same for two records that point to each other. A removed value of a field with a default: empty after restoring. A field removed, one added and one made required in between. 30 days and one more. Two restore at once                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 22       | A deleted record that needs a newer release, asked for by somebody who may not read it: `data.not_found`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 47 to 61 | In a route, an action, a job and a hook, each with a role of its own. An article that was a draft, a salary that was not final, and a ticket that changed its team, each with a grant without a condition, with one and `history: true`, and with one alone: `access.denied`, and nothing of the old values. The same with a restriction. Two grants of which only one says it, and only the other one fits. A field that only a grant without it covers. An entry with a hidden field whose values are gone, beside one whose values are there: `kept: true`. A deleted record with a condition on a field, before and after its values went. An append-only record after 91 days. 101 entries that can be shown, 100, and 100 with a hidden one behind them. 1,000 hidden ones and nothing behind them: an empty page without `more`. 1,001: an empty page with `more`, and `next` leads on. 90 and 400 days, one day before and after. `before` and `limit` with 0, 1.5, 101, `null` and a text. An asker with a secret and a scope, and a system role: neither is in any answer. A member who got a role: nothing for whoever may not see it |
| 29 to 35 | Marked values in each hidden field and record: in no answer. A right that ended. A deleted record before and after its values went. A target that is hidden, and one that is gone: the same answer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 36 to 43 | A marked name, then removed: the text is in no table, except as the current value. A lost link whose field was removed: it does not come back. The same while ten others change the record. The name in an append-only record, and a required number there. Stopped after each transaction, then called again                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 44 to 46 | Each limit, one day before and after. Stopped halfway. Two workspaces: the other one stays                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

**Tried so far,** on PostgreSQL 16 and MariaDB 11.8: 1,000 deletions as below. No task was left without its ticket, there was no other error and no `system.busy`, and the slowest took 10 and 29 milliseconds.

What was asked of rules 3 and 4: PostgreSQL lets somebody add a record that points to a locked one, and MariaDB makes them wait. Passed when 1,000 deletions, each with a task added at the same moment, leave no task without its ticket, and none fails with anything but `data.not_found` for the one who added it, or `system.busy` for at most 1 in 100.

## Changes

- 2026-12-23, after the review: rules 4, 19, 20 and 41, and an index. A circle had no way back, and a value that was removed could have come back as the default of its field.
- 2026-12-23, by RFC 26: rules 31 and 35, an entry has its `cause`. Without it, nobody could see that an action came from the command line (S-032.4).
- 2026-12-23, rules 16 and 27: how a value of an unknown column is read, kept and given back. Rule 22: whoever may not read the record hears nothing else about it.
- 2026-12-23, rule 29: who sees that a role or a token was given (RFC 38 and 39).
- 2026-12-23, by RFC 40: `allocation.taken`, in rule 26.
- 2026-12-23, rule 31: an entry can get more parts later.
- 2026-12-24, by S-089: the cause `sign_up`, and an entry without `by`.
- 2026-12-26, rule 7: in code, a record that somebody else changed after the action read it is not deleted. Routes and services made it common to look at a record first and then decide.
- 2026-12-26, rule 20: what a circle answers in which no relation may be empty. A record that points to itself is one too: the first run of the test for it failed on MariaDB alone.
- 2026-12-26, rules 7 and 17: what `load` read counts, and which of two records took one along. In a circle, two could have named each other.
- 2026-12-26, rules 7, 11 and 14: only what an author wrote under `writes` counts. The catalog names the own collection for each action of the model, so where a collection points to itself, rule 13 was never asked. And what a before hook of a called action read.
- 2026-12-26, rules 13, 21 to 24 and 27: what building it showed. Above all, a new value can open a record as an emptied link can, and what comes along is known from the trash and not from the `onDelete` of today.
- 2026-12-26, rules 29 and 47 to 61: reading the history, looked at once more before it is built. Code can read it too, which rule 29 had left out before there were routes and services. A right with a condition does not open what the record was before, unless the grant says so. An append-only record keeps its values in itself, so by rule 34 they would have been missing. `more` counts what can be shown, with an end. In `HistoryEntry`, a field has its name in place of its ID, and `by` no longer is the asker as it is stored.
- 2026-12-26, rule 31: the fields of an entry come in the order of the schema file. The two databases store them in different orders.
- 2026-12-26, rule 44: the trash empties itself each night, beside the old repeat keys, and `expire` is no function of `RecordStore` any more. It has to run without jobs too, and values and entries go by month.
