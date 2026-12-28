# RFC 24: Saving records

Status: accepted

Stories: S-049.1 and S-049.2, and what S-049.4 needs to be written. Also S-025.3 for creating and changing

Decisions used: DAT-06, DAT-07, DAT-08, DAT-13, DAT-17, DAT-19, DAT-24, DAT-29, DAT-44, BEH-02, BEH-04, UCS-03

Decisions added or changed: none. It replaces the tables for history in RFC 2, and changes RFC 16, 19 and 23, as listed under "Changes to other RFCs"

## Summary

Every change of a record goes through one path in `data`: lock, test rights and version, apply, check, test rights again, write. The history is collected on the way and saved at the end of the same transaction. So a record, its version, its history and its events never disagree.

This RFC covers creating, changing and transitions. Deleting, restoring, reading the history and removing old values for good come in RFC 25, on the same tables.

## Example

Ana and Tom both have version 7 of a ticket open. Tom saves another priority. Then Ana saves:

```json
{ "id": "0197f0c2-0000-7000-8000-000000000005", "version": 7, "subject": "Printer on fire" }
```

She gets `data.version_conflict` with `version` 8 and `changed: ["priority"]`. If she may not read `priority`, the list is empty.

The app has an action that raises a ticket and counts it at the customer:

```ts
async run(ctx, input) {
  const ticket = await ctx.data.ticket.get(input.ticket);
  await ctx.data.ticket.update(input.ticket, { priority: ticket.priority === "low" ? "normal" : "high" });
  await ctx.data.customer.add(ticket.customer, { escalations: 1 });
  return {};
}
```

- `update` needs no version in this code: the ticket is the target, so it was locked before the code read it.
- `add` needs none either: it replaces nothing. Two of these at the same moment both count.
- If the second change fails, the priority is as before, and the history has no entry.

## Rules

### Locking

1. Step 9 of RFC 23 locks each record that the input names, if the catalog says that the action changes or deletes that collection or a field of it. An action that it calls counts too, and so on. The others are only read again.
2. Locks are taken by collection, by its whole name with `<`, and in each by ID (RFC 16 rule 33). A later call of `ctx.data` locks what it changes at that moment, if it is not locked yet.
3. What was read before a lock is never used. If one record is locked, the statement that locks it gives its own columns too, as they are after the wait (RFC 16 rule 33). Everything else is read by a statement that begins after the lock: links of a field with several, related records, and what a condition asks for. PostgreSQL reads only the locked row anew after a wait. What the same statement takes from other tables would be from before it. RFC 81 rules 19 to 23 say when this statement also looks who asks and whether they may see the record.
4. A record that is not there after locking gives `data.not_found`.

### Rights

5. Rights are decided by `decide` (RFC 22) for each bearer, before the change and after it. The state after is made in memory. So the rights are tested before anything is written, and a refusal comes before `data.conflict`.

   Where the definition of the action declares the collection or field under `writes`, only the grant to write is left out (`declared` in RFC 22). Each bearer still has to be allowed to read a record that is changed, otherwise it is `data.not_found`. Every restriction holds, before and after.
6. The parts of a condition about the record itself are answered in memory. Each part that asks about related records (`has` in RFC 21) is one statement for all records of the call at once. It ties them to the value that the relation has before, or will have after.
7. For a new record, no other record points to it yet. So `some` from the other side is false without a statement. Only a record that has an ID of its own and points to itself is looked at in memory. This is about the relations of the new record itself. One relation further in, the new record counts like any other (rule 5): for "the customer has no urgent ticket", a new urgent ticket is one of the tickets of that customer. The same holds for a changed record, wherever a condition about the state after meets it: it counts with its new values, and its old row does not count beside them.
8. At the end of the action, the restrictions are tested once more on the final state of each record that was changed. So a second change in the same action cannot get around one. This gives `access.restricted`. Right after that, RFC 40 rule 14 gives out what the changed records take, or refuses it. The history is written after both.
9. The fields that are tested are those that were given, also where the value stays the same. Otherwise the answer would tell the value. On a new record, a value that equals the default counts as not given, because the default is filled in before `data` sees the input. Whoever leaves the field out gets the same record. For a transition, no field is tested: its right covers those in `require` (RFC 22 rule 6), and `move` refuses every other one with `input.invalid`.

### Versions

10. A **replacing** change gives a field a value, `null` included, or is a transition. It needs `version` or `expectedEditVersion`, whatever the record holds. Without one, it gives `data.version_required`.
11. Not replacing are: a new record, `add`, and single links of S-054.2. A version that is sent with them counts all the same. A whole list of links needs `version` itself.
12. `version` has to be equal to that of the record. `expectedEditVersion` has to be at least its `edit_version` and at most its `version`. Otherwise the change gives `data.version_conflict`.
13. That error has the version of the record, and the names of the fields that changed since, as far as each bearer may read them. They come from the history. An entry that is not kept any more is missing from the list. What a member's history has besides fields, such as `core.roles` and `core.tokens`, is named only to those who may see it there.
14. In code, `update` and `ctx.run` need no version for a record that this action had locked before the code last read it: one of rule 1, or one that `get` read with `lock: true`. Step 9 counts as reading: code that never reads its target replaces values in it without a version, and that is meant. For any other record, the code gives the version that `get` returned.

    **A transition needs one too,** also for a record that the code itself has not read: another piece of code of this request, or a question such as `exists`, can have decided by it. For an ID that no input has as a link, such as one in the body of a signed message, `await data.invoice.get(id, { lock: true })` stands before `await data.invoice.pay(id)`. **If the code gives no version and nobody could have sent one,** because the request is a signed message, a job or a command, that is a mistake of the code: the caller hears `action.failed`, and the report names the collection, the method and this line.

    An action of the model that the request itself named, such as `ticket.update`, is no such code. Whoever asked saw the record earlier, so the version has to be in the input, although step 9 has locked the record. Without it, rule 10 gives `data.version_required`.
15. A change raises `version` by 1. It sets `edit_version` to the new `version` if a replacing change altered a value, or if rule 16 counts it as changed.
16. If no value differs from the one that is there, nothing is written: no version, no `updated_at`, no history. But a given field that a bearer may not read, on the record before or after, always counts as changed, also with the same value: for `version` and `edit_version`, `updated_at`, the history, the hooks and the events. The history then has a row whose old and new value are the same. Otherwise somebody who may only change a salary could try numbers until nothing changes, and then know it. Values are compared in the form that the column gives back, so `12.5` equals `12.50`, and then by their plain form (RFC 13 rule 31).
17. Several changes of one record by the same part of an action (rule 34) raise the version once, as long as no other part changed it in between.

### What may be changed

18. A record is `locked` when one of its state fields is in a state with that effect. Then each change gives `data.locked`, except a transition of this field out of that state. The error names the collection only.

    A state that the model does not have comes from a newer release (S-027.2). Then nobody here knows whether it locks. So each change, each transition and deleting gives `migration.unknown_state`, in the place of `data.locked`. It names the collection only.
19. A record of an append-only collection can only be created. Any other change gives `data.append_only`.
20. A state field changes only by its transition, and a `number` never. In code, another way gives `action.undeclared`.
21. A transition tests the state of the locked record. If it is not in `from`, the answer is `state.not_allowed`. It names the states from which the transition starts, and the present one only if each bearer may read that field.
22. After the change, each required field that was given, and each in `require` of the transition, has a value. For a relation with `many`, RFC 67 rule 21 says what that means. On a new record, that is every required field. Otherwise it is `input.invalid`, which names them. So a ticket from before `team` became required can still get another priority (S-027.2).
23. `data` checks each value with `checkValue` (RFC 14), also one that comes from code. A wrong one from code gives `action.failed`. Code can also give a `Decimal` or a `Money` (RFC 34 rules 21 and 22).
24. `add` takes `integer`, `bigint` and `decimal`, with a number that may be negative. An empty field counts as 0. Each bearer needs the right to read the field on the record before, also in code with declared `writes`. Otherwise it is `access.field_denied`, before the value is looked at. A result outside the limits of the field gives `action.failed`, because whoever ran the action sent nothing wrong (S-017.2). Without that right, somebody could add larger and smaller numbers until they know the value.
25. If several of these apply, the order of S-049 holds. `state.not_allowed` comes right after `data.version_conflict`.

### What is written

56. A change writes only the columns of the fields that it changed, and those of `data` itself, such as `version`. So a value stays that this release does not know (S-027.2).
57. A relation that is given as `{ "unavailable": true }` counts as not given, from outside and from code. So whoever saves a ticket as they got it keeps the link that they may not see (S-025.2).

### In how few messages

62. A write is **held** if no code of an app or a plugin waits for its result: that is what an action of the model writes when the request itself named it. What code changes through `data` is written at once, as before.
63. Held writes go to the server before every other statement of the transaction, and before code of an app or a plugin runs. So whoever reads sees what was changed before, no later change of the same record overtakes a held one, and what points to a new record never comes before it.
64. At the end, what is still held goes together with the history and the new jobs, after the tests of rule 8, in one message (RFC 16 rule 105). For most changes that is the record, the forms of its texts for searching ([RFC 28](./0028-text-without-case-and-accents.md)) and the three tables of the history.
65. If RFC 16 does not let them go together, such as two records of one collection, they go in as few messages as it allows, in the order in which they came.
66. A new record without a given ID has its row in `sys_record` in the same message. With a given ID, that row comes first and alone (rule 31).
67. Everything about errors stays: rules 28, 47 and 48 hold for the write that failed. Only when two things are wrong at once can the answer be another one than before: a refusal of rule 8, or `allocation.taken` ([RFC 40](./0040-giving-out-once.md)), can now come before `data.conflict` and `data.not_found` of a held write.
68. If a held change does not find its record, or the record has no row yet for searching, what happened before happens now, after the message: the first ends the action, and the second is made up for with statements of their own.

### New records

26. Without an ID, `data` makes one with `newId` of the action. With one, it has to be of version 7, otherwise it is `input.invalid`.
27. Each record has a row in `sys_record`, made with it. The row stays as long as anything of the record is kept: itself, its copy in the trash, or its history. So an ID is used once in a workspace, over all collections. The ID of a member counts as used too, also of one who was removed, and a new member gets no ID that has a row here. Otherwise the two would have one history.
28. An ID that has a row already gives `data.conflict`, which names `id` and nothing else. There is one exception: the request itself named the action of the model that creates, such as `ticket.create`, and the same caller made that record with the same content and may still read it. This counts as done. `repeated` is then true, and `actions` runs no hook, emits nothing and saves nothing but the answer for a repeat key. The answer has the ID and the version of now.

    In code and in a called action it stays `data.conflict`. Otherwise the rest of that code would run a second time. Whoever wants to repeat such an action safely sends a repeat key.
29. The same content means the same hash: the SHA-256 of the plain form of collection, ID and given values. It stands in `sys_made`, only for a record whose ID was given, for 30 days. So it goes before the values that it was made from. Removing values of the record for good (S-049.5) removes its row at once. If a given value is a secret, no row is written. Without a row, rule 28 gives `data.conflict`.
30. A `number` gets the next one of its row in `sys_counter`, right before the record is written. The row stays locked until the action is saved. So a later number always belongs to a record that was saved later.
31. A given ID and the first number of a workspace use `claim` (RFC 16 rule 70). If it says `"there"`, the transaction is undone and tried again as after a collision. If it says `"busy"`, the answer is `system.busy`.
32. `created_at` and `updated_at` are `ctx.now`. `created_by` and `updated_by` are the member who acts, also through an agent, and empty for a system role or a service.

### History

33. An action that changed anything or emitted an event writes one row in `sys_commit`, with its own ID, when, who, the action and its cause. It is written at the end, with the same ID in each try.
34. `parts` holds who made the changes: the action itself, each action that it called, and each hook that changed something. Each has the name, its place in the list of the one that caused it, and who it ran as. The first one is the action itself. It ran as the asker, for a service or a member with the ID of the token that was used (S-061.5). If nobody asked, this is absent: a member whom the operator adds (RFC 38 rule 25) or who signed up (RFC 45 rule 47).
35. Each run of changes to one record by one part, with no other part in between, gives one row in `sys_change`, with the version that came out. It goes from the values before the first change to those after the last.
36. If nothing differs in the end, and no field counts as changed by rule 16, there is no row, although the version rose. Readers have to accept gaps in the versions anyway.
37. `fields` names each changed field by owner and ID, with a hash of its values. Only a field with several links can stand there as `{ "hash": …, "whole": true }` ([RFC 67](./0067-fields-with-several-links.md) rule 23). `sys_change_values` holds for each the old and the new value, and a random salt of 128 bits, written as 32 hexadecimal digits in small letters. Each of the two stands there as `{ "value": … }`, and a large one as `{ "large": "sha256:…" }` (rule 49). So a value that looks like the name of a large one is still told apart from it. The hash is the SHA-256 of the plain form of the list `[salt, old, new]`, with the salt as that text and the two in the form in which they stand there. So the hash can still be worked out when the large value is gone.

    With the salt `00112233445566778899aabbccddeeff`, `low` as old and `high` as new value, the text is `["00112233445566778899aabbccddeeff",{"value":"low"},{"value":"high"}]`, and its SHA-256 `c7c5a000a26128c090f24f175b4505f29b899ac7ae6b798eb1a4c8e0f45b6a8b`.
38. So the values of one field can be removed later, and the entry still proves the others. The salt goes together with them. Without it, nobody can guess what the removed hash was made from.
39. A relation with `many` holds the removed links as old and the added ones as new, each as a list of IDs ([RFC 67](./0067-fields-with-several-links.md)).
40. A new record of an append-only collection has only the names of its fields in the history, without values, salt and hash: it is its own proof. Every other new record has them, with `null` as old.
41. A type of field that holds a secret gives `{ "secret": true }` in place of values and hash. No type does so yet.
42. No action, hook or plugin reaches the `sys_` tables: they are no collections, and `ctx.data` throws for them. In `Table` (RFC 17) the collection of each is `core` and its own name, so that `keyOf` can name it. `core.member` is a collection that code can read like any other. Creating, changing or deleting one through `ctx.data` throws a `TypeError`, because only the actions of the core do that.

### Events and limits

43. `events` of the row in `sys_commit` holds the events that code and transitions named, and is an empty list without any. Each is `{ event, record, version, part }`: its name, the ID of a record of its collection, the version that this one has at the end, and the place in `parts` of whoever emitted it. It holds no values: whoever hears of it reads the record, with their own rights (S-060.2). One action, with all that it calls, names at most 1,000 of them. The next one gives `action.failed`, so that a loop with a mistake writes no endless row. `created`, `updated`, `deleted` and `restored` are not in it: whoever fills the feed makes them from `sys_change`.
44. At most 500 records are changed in one action, each counted once, with all that hooks and called actions change. The next one gives `data.too_many_records`.
45. `fill` of RFC 19 takes the same path without rules 5 to 14, 18, 19 and 44, and without hooks. It writes the cause `migration`, and raises `version` alone.
46. For a dry run, rule 16 holds in the same way. `data` gives what rules 33 to 43 would have written, with the events that the feed would make from `sys_change` (S-051.5), and writes everything before the transaction is undone.

### Links that were looked up

61. If an action of the model (RFC 23 rule 49) saves a link that its input names, the link is not looked up once more: step 9 of RFC 23 has done that, or step 5 in its place (RFC 23 rule 61), with the rights of the same bearers, in the same try, and after the last lock on a named record. No code of an app or a plugin runs between the two. For a link that code gives, that a hook brought in or that comes from anywhere else, it is looked up when the record is saved.

### Errors of the database

47. `database.unique` becomes `data.conflict`, with the names of the fields, or `id`.
48. `database.reference` on a new or changed record becomes `data.not_found`, with the name of the relation. The target was deleted at that moment.

### Which record an event is about

55. `ctx.emit(event, record)` takes the ID of a record of the event's collection. It is tested in step 11, with the bearers of the code that emitted it. One of these has to hold: they may read the record as it is at the end; they could read it as it was before this action, by what the history of the record itself says; or this action has read it before for the same bearers, by its input, by `get`, `find`, `findOne` or `each`, or to change or delete it. A record that an `include` brought along counts as read. What `history`, `count`, `sum` and `exists` give does not. So an action that hands a ticket on, or deletes it with its customer, can still say so, and a job that starts by this event gets the record. Otherwise the action fails with `data.not_found`. Another kind of value gives `action.failed`.

### In which form it is written

58. `form` is 1. In `sys_commit` it says how `parts`, `events`, `fields` and `values` of this commit are written, and by which plain form their hashes were made. `sys_made` and `sys_request_key` have one of their own, for the hash, and for the hash and the answer.
59. A change of any of these forms gets the next number. A release can read every lower one, and works out a hash again in the form of the row. So the first release has the number already: old rows would not tell it later (S-076).
60. A release that meets a higher number does not guess. A repeat key gives `request.in_progress`, because a server of the newer release has the answer. A new record with the ID of that row gives `data.conflict`. Whoever reads the history or the outbox says in its own RFC what happens there.

### Large values

49. A value whose plain form has more than 8 KB (8,192 bytes) stands once in `sys_change_large` for each month in which a change has it, and the history names it by its SHA-256. So the new value of one change and the old one of the next are one row, if both are of the same month ([RFC 63](./0063-tables-that-can-grow.md)).
50. Of each field of a record, the latest 100 of these rows are kept, and none longer than 90 days. The history says of an older one that it is not kept any more. Removing the values of a field for good removes these rows too.

### For the package `actions`

51. `attempt` runs its function in one `transaction` (RFC 16), and again after a collision as RFC 23 rule 26 says. It gives the function a new `Attempt` each time. What the function throws undoes everything. So a dry run ends by throwing.
52. `claimKey` takes the row of a repeat key with `claim` (RFC 16 rule 70), and `saveAnswer` writes the answer into it. `answerOf` reads a saved one with its hash, outside of the transaction of the action. With `wait`, for rule 40 of RFC 23, it also finds out whether somebody is still saving this key. A row that is not saved yet cannot be read, so if there is none, `answerOf` tries `claim` in a short transaction of its own, which is always undone. `"new"` means that nobody has the key. After `"there"` it reads once more. `"busy"` it passes on. Without `wait`, for step 4, it only reads: step 8 waits anyway. It also gives `"busy"` if the row has a higher `form` (rule 60). The caller then hears `request.in_progress`. A row older than 24 hours counts as absent for all three, and `claimKey` deletes it first. For a key with `ofJob` neither is so, however old the row is: a job runs once, also when it is tried again after days (RFC 23 rule 39).
53. `missing` is for step 5 of RFC 23. It reads the named records before the transaction with the rule for reading of each of its `readers`, one statement for each collection and list of readers, and says which of them are missing, hidden or deleted, but not which of these it is. For `restore`, it looks among the deleted ones.
54. `read` gives a before hook its `ctx.data`. Each call there is a `read` of RFC 16 by itself, so two calls can see two states.

## What changes under DAT-24

The decision itself stays as it is: a lasting envelope, a payload that can be removed, and revisions in the trash. So do its times, and its limit of 8 KB for a value that stands in the payload. Two details below it change:

- **One hash for each field,** not one for the whole payload. S-049.5 removes the values of a single field, and the others have to keep their proof.
- **No parts by month.** Only an account that may change tables can make and drop them, and that of the app may not (RFC 19).

The 8 KB rule is there because each save of a long text would otherwise write all of it twice. A text of 200 KB that is saved 500 times would take 200 MB. With rules 49 and 50 it takes at most 20 MB.

## Tables and types

On PostgreSQL. MariaDB has the types of RFC 17 rule 6. `tablesOf` gives them after `sys_member`, with names for keys and indexes by RFC 17 rule 18.

```sql
CREATE TABLE "sys_record" (
  "workspace_id" uuid                      NOT NULL,
  "id"           uuid                      NOT NULL,
  "collection"   varchar(190) COLLATE "C"  NOT NULL, -- owner and ID
  "state"        varchar(16)  COLLATE "C"  NOT NULL, -- 'live', 'deleted', 'merged' or 'gone'
  "leads_to"     uuid,                               -- after a merge (S-068)
  "turn"         bigint                    NOT NULL DEFAULT 0, -- RFC 40 rule 17
  "ended_at"     timestamptz(3),                     -- when it was deleted (RFC 63)
  PRIMARY KEY ("workspace_id", "id")
);
CREATE INDEX ON "sys_record" ("workspace_id", "leads_to" NULLS FIRST, "id");
CREATE INDEX ON "sys_record" ("workspace_id", "ended_at" NULLS FIRST, "id"); -- for those whose history is gone (RFC 63)

CREATE TABLE "sys_counter" (
  "workspace_id" uuid                      NOT NULL,
  "field"        varchar(300) COLLATE "C"  NOT NULL, -- owner and ID of the collection and the field
  "last"         bigint                    NOT NULL,
  PRIMARY KEY ("workspace_id", "field")
);

CREATE TABLE "sys_commit" (
  "workspace_id" uuid                      NOT NULL,
  "id"           uuid                      NOT NULL,
  "at"           timestamptz(3)            NOT NULL,
  "action"       varchar(190) COLLATE "C"  NOT NULL,
  "cause"        varchar(16)  COLLATE "C"  NOT NULL, -- 'request', 'job', 'import', 'command', 'migration' or 'sign_up'
  "member"       uuid,                               -- the person, also when an agent acted
  "parts"        jsonb                     NOT NULL, -- rule 34
  "events"       jsonb                     NOT NULL, -- rule 43
  "form"         bigint                    NOT NULL, -- rule 58
  PRIMARY KEY ("workspace_id", "id", "at")
);

CREATE TABLE "sys_change" (
  "workspace_id" uuid                      NOT NULL,
  "record"       uuid                      NOT NULL,
  "version"      bigint                    NOT NULL,
  "at"           timestamptz(3)            NOT NULL, -- that of the commit
  "commit"       uuid                      NOT NULL,
  "part"         bigint                    NOT NULL, -- the place in "parts"
  "collection"   varchar(190) COLLATE "C"  NOT NULL,
  "kind"         varchar(16)  COLLATE "C"  NOT NULL, -- 'create', 'update', 'delete', 'restore' or 'merge'
  "fields"       jsonb                     NOT NULL, -- { "<owner and ID>": "sha256:..." }, or { "hash": "sha256:...", "whole": true } (RFC 67)
  PRIMARY KEY ("workspace_id", "record", "version", "at")
);
CREATE INDEX ON "sys_change" ("workspace_id", "commit", "record");

CREATE TABLE "sys_change_values" (
  "workspace_id" uuid                      NOT NULL,
  "record"       uuid                      NOT NULL,
  "version"      bigint                    NOT NULL,
  "at"           timestamptz(3)            NOT NULL,
  "values"       jsonb                     NOT NULL, -- { "<owner and ID>": [old, new, salt] }, old and new as { "value": ... } or { "large": "sha256:..." }
  PRIMARY KEY ("workspace_id", "record", "version", "at")
);

CREATE TABLE "sys_change_large" (
  "workspace_id" uuid                      NOT NULL,
  "record"       uuid                      NOT NULL,
  "field"        varchar(190) COLLATE "C"  NOT NULL, -- owner and ID
  "digest"       varchar(71)  COLLATE "C"  NOT NULL,
  "month"        date                      NOT NULL, -- the first day of the month of the change, in UTC
  "value"        jsonb                     NOT NULL,
  PRIMARY KEY ("workspace_id", "record", "field", "digest", "month")
);

CREATE TABLE "sys_made" ( -- rules 28 and 29
  "workspace_id" uuid                      NOT NULL,
  "record"       uuid                      NOT NULL,
  "collection"   varchar(190) COLLATE "C"  NOT NULL,
  "at"           timestamptz(3)            NOT NULL,
  "caller"       varchar(190) COLLATE "C"  NOT NULL, -- RFC 23 rule 36
  "hash"         varchar(71)  COLLATE "C"  NOT NULL,
  "form"         bigint                    NOT NULL, -- rule 58
  PRIMARY KEY ("workspace_id", "record")
);
CREATE INDEX ON "sys_made" ("workspace_id", "at", "record");
```

None has a foreign key. `sys_commit`, `sys_change` and `sys_change_values` are split by month by `at`, and `sys_change_large` by `month`, so that a whole month can go at once. [RFC 63](./0063-tables-that-can-grow.md) says how the months are made and emptied.

In `contracts`:

```ts
export type RecordValues = Readonly<Record<string, unknown>>;
export interface Seen {
  readonly version?: number;
  readonly expectedEditVersion?: number;
}
export type Got = RecordValues & { readonly id: string; readonly version: number };
export interface ReadCollection {
  // Gives the fields that each bearer may read, or those of `select`. `data.not_found` if the record is not there for them.
  // To name another field throws `access.field_denied`, in `select` and when the code reads it.
  // `include` also gives what its relations lead to (RFC 27 rule 47).
  get(id: string, options?: { readonly select?: readonly string[]; readonly include?: InCode }): Promise<Got>;
  // `find`, `findOne`, `exists` and `totals`: RFC 27
}
export interface Collection extends ReadCollection {
  // `lock` is for the record itself, and not for what `include` brings along.
  get(
    id: string,
    options?: { readonly select?: readonly string[]; readonly lock?: boolean; readonly include?: InCode },
  ): Promise<Got>;
  create(values: RecordValues & { readonly id?: string }): Promise<{ readonly id: string; readonly version: number }>;
  update(id: string, values: RecordValues, seen?: Seen): Promise<{ readonly version: number }>;
  add(
    id: string,
    amounts: Readonly<Record<string, number | string>>,
    seen?: Seen,
  ): Promise<{ readonly version: number }>;
}
// Throws for a name that no collection has, and names those there are.
export type ReadAccess = (collection: string) => ReadCollection;
export type DataAccess = (collection: string) => Collection;
```

In `data`:

```ts
export interface ChangePart {
  readonly name: string; // of an action or a hook
  readonly by?: Asker; // RFC 23. Absent: nobody asked (rule 34)
  readonly causedBy?: number;
  readonly asked?: true; // an action of the model that the request itself named: rules 14 and 28
}
export interface Save {
  // one try of one action
  part(part: ChangePart, bearers: readonly Principal[]): PartAccess;
  load(named: readonly (Named & { readonly seen?: Seen; readonly action?: AskedAction })[]): Promise<void>; // step 9. All at once, because of rule 2
  changed(readers: readonly Principal[]): Promise<readonly Change[]>; // only the records and fields that each of them may read, and never a secret. The right may go by a related record, so it can ask the database
  end(events: readonly Emitted[]): Promise<void>; // step 11: rules 8 and 33 to 43
}
export interface Named {
  readonly collection: string; // the whole name, as in `ctx.data`
  readonly id: string;
  readonly readers: readonly Principal[]; // RFC 23 rules 12 and 13: with `asRole`, the system role
}
/** Only for the target of an action from code: RFC 23 rule 6. */
export interface AskedAction {
  readonly name: string;
  readonly askers: readonly Principal[];
}
export interface PartAccess {
  readonly data: DataAccess; // refuses what the definition does not name
  readonly repeated: boolean; // after `create`: rule 28
  move(
    collection: string,
    id: string,
    transition: string,
    values: RecordValues,
    seen?: Seen,
  ): Promise<{ readonly version: number }>;
}
export type At = Session; // RFC 16. `actions` only passes it on
export interface RequestKey {
  readonly caller: string; // RFC 23 rule 36
  readonly action: string;
  readonly key: string;
  readonly ofJob: boolean; // the request has the cause `job`: rule 52
  readonly now: string; // when the request came: all three functions count the 24 hours from it
}
export interface Attempt {
  readonly at: At; // for the roles of the caller, read again
  missing(named: readonly (Named & { readonly deleted?: boolean })[]): Promise<readonly number[]>; // rule 53, in this transaction (RFC 23 rule 57)
  claimKey(key: RequestKey, inputHash: string): Promise<"new" | "there" | "busy">;
  saveAnswer(key: RequestKey, answer: Json): Promise<void>;
  begin(about: CommitHead): Save;
}
export interface RecordStore {
  attempt<T>(workspaceId: string, work: (attempt: Attempt) => Promise<T>, signal: AbortSignal): Promise<T>; // rule 51
  answerOf(
    workspaceId: string,
    key: RequestKey,
    wait: boolean,
  ): Promise<{ readonly inputHash: string; readonly answer: Json } | "busy" | undefined>;
  missing(workspaceId: string, named: readonly (Named & { readonly deleted?: boolean })[]): Promise<readonly number[]>; // the places in `named`
  read(workspaceId: string, readers: readonly Principal[]): ReadAccess; // rule 54
  at<T>(workspaceId: string, work: (at: At) => Promise<T>): Promise<T>; // step 2 of RFC 23, before the transaction
  readonly work: RecordWork; // RFC 19; `forget` is in RFC 25
}
export function makeRecordStore(options: {
  readonly database: Database;
  readonly model: Model;
  readonly tables: readonly Table[];
  readonly actions: Actions; // the catalog of RFC 14, for rule 1
  readonly access: Access;
  readonly migrations: History["finished"]; // RFC 18, for RFC 25 rule 27
}): RecordStore;
```

`Change` has the collection, the ID, the kind, the version, and the old and new values. `Emitted` has the name of an event, the ID of its record and the part that emitted it. `CommitHead` has the ID, `now`, `newId`, the action, the cause, the `caller` of RFC 23 rule 36, and the author.

```
packages/core/contracts/src/data/  access.ts
packages/core/data/src/
  save/     save.ts  lock.ts  rights.ts  versions.ts  apply.ts  write.ts  create.ts  counter.ts  transition.ts
  history/  collect.ts  write-history.ts  hash.ts
  fill.ts
```

## Errors

| Code                      | When                | What the caller can do                          |
| ------------------------- | ------------------- | ----------------------------------------------- |
| `data.not_found`          | Rules 4, 48 and 55  | Nothing: it is not there for them               |
| `data.version_required`   | Rules 10, 11 and 14 | Read the record and send its version            |
| `data.version_conflict`   | Rules 12 and 13     | Read it again, look at what changed, save again |
| `data.append_only`        | Rule 19             | Add a new record                                |
| `data.locked`             | Rule 18             | First take it out of its state                  |
| `migration.unknown_state` | Rule 18             | Do it on a server of the newer release          |
| `state.not_allowed`       | Rule 21             | Read it again                                   |
| `data.conflict`           | Rules 28 and 47     | Choose another value                            |
| `data.too_many_records`   | Rule 44             | Do it in smaller parts                          |
| `input.invalid`           | Rules 22 and 26     | Correct the field that it names                 |

The `access` errors are those of RFC 22, `system.busy` that of RFC 23.

## Security and tenancy

- **Who may change a field can still find out something about its value,** also without the right to read it: a unique value gives `data.conflict`. `add` tells nothing, because it needs the right to read (rule 24). Whether a given value is the same as before, nobody sees (rule 16). To keep a value from somebody, the right to change it has to be withheld too. The page on access says so.
- **Another workspace:** each table begins with `workspace_id`, and RFC 16 refuses a statement without it. The same ID in two workspaces is two records.
- **What an error tells:** `data.conflict` for an ID is the same for a hidden, a deleted and any other record (rule 28). For a unique value it tells that somebody has it, as S-049 says under "Limits".
- **What a version tells:** a gap says that something changed that the reader may not see. S-049 accepts that.
- **Two at the same moment:** the lock puts them one after the other. The second one reads after the first was saved, and its old version no longer fits.
- **Another try** begins with nothing in memory: `begin` is called again.
- **The history holds personal values** in clear text, like the records. Whoever reads the database reads both.

## Changes to other RFCs

- **RFC 16:** `lock` gives the row too (its rule 33), and `runAll` sends several writes as one (its rules 105 to 111).
- **RFC 2:** the tables above replace `sys_commit`, `sys_change`, `sys_change_payload` and `sys_outbox`, and RFC 23 has replaced `sys_idempotency`. The page on running the system no longer makes parts for each month.
- **RFC 14:** rule 45 lets `{ "unavailable": true }` pass for a single relation of a `create`, an `update` or a transition (rule 57 here).
- **RFC 16:** the function of `transaction` may throw `tryAgain()`. That counts as an error of its rule 18. A caller cannot make it look like an error of the server.
- **RFC 19:** `fill` is built by rule 45.
- **RFC 3:** `ctx.emit` in its example takes the ID of the ticket, and no data.
- **RFC 23:** `emit` is `emit(event: string, record: string): void` (rule 55). Step 9 locks by rule 1. `sys_request_key` has `form` (rule 58). By its rule 49, `actions` says for an action of the model whether the request itself named it (rules 14 and 28 here). Rule 51 there compares values. A field that counts as changed by rule 16 here sets off its change hooks in that round as well, although the value is the same.
- 2026-12-26, by RFC 67, rule 39: which of the two lists is old and which is new. Rule 37: a whole list of links has a mark beside its hash.

## What we did not choose, and why

| Alternative                                             | Why not                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ctx.data.ticket.get(…)`                                | **Chosen after all, by [RFC 58](./0058-routes.md), and `ctx.data("ticket")` is gone.** The reason against it was that TypeScript cannot know the names of an app: with strict settings each call needs a `?.`, and then a wrong name does nothing, without a word. Since [RFC 46](./0046-types-from-the-schema.md) it knows them, and a name that no collection has throws |
| Write first, then test the rights in SQL                | Less code. But a taken value would be told to somebody who may not make that change, and on PostgreSQL the transaction is lost after it                                                                                                                                                                                                                                    |
| No row in `sys_record`, and a look into the history     | One row less for each new record. But only a key over all collections stops two with one ID at the same moment, and S-068 needs the row anyway                                                                                                                                                                                                                             |
| Numbers in blocks for each server                       | Two new tickets of one workspace would not wait for each other. But a later ticket could get a lower number, and DAT-44 says that they rise                                                                                                                                                                                                                                |
| A number from a transaction of its own                  | It would need a second connection while holding the first (RFC 16 rule 22). With a full pool, all wait for each other                                                                                                                                                                                                                                                      |
| History split by month                                  | Removing old rows would be nearly free. But the app would need the right to change tables, or the operator a monthly task                                                                                                                                                                                                                                                  |
| One hash for the whole entry, as in DAT-24's first form | Smaller. But removing one name for good would take the proof of all other fields with it                                                                                                                                                                                                                                                                                   |
| Code that never needs a version                         | Easier to write. But code that read a value before somebody else changed it would overwrite that without a word                                                                                                                                                                                                                                                            |
| Saving everything at the end                            | Code would not find what it has just written, and could not answer a taken value. Rules 62 to 68 hold only what no code waits for, and send it before anybody reads                                                                                                                                                                                                        |

## Left out

- The events stand with their commit and go with it. Removing for good need not reach them, because they hold no values. The answers saved by RFC 23 end after 24 hours, and that of a job when the job goes.
- Deleting, what goes along or loses its link, restoring, reading the history, and removing for good: RFC 25.
- Files and links to any record. Relations with `many` are in [RFC 67](./0067-fields-with-several-links.md). Rules 11 and 39 and `sys_record` leave room for them.
- Merging, outside IDs and a program that says that it overwrites (S-068). `leads_to` and `'merged'` are there for them.
- `onStale: "merge"`, blocks, allocation, computed fields and records that belong to a source.
- The feed, and jobs that an action starts.

## How to test it

All of it on both databases, except where a rule speaks only of memory.

| Rules    | Test                                                                                                                                                                                                                                                                                                                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1 to 4   | Two actions that lock the same two records, named in opposite order: no collision. `ticket.reply` of RFC 3, which calls `ticket.wait` without a version. A record is deleted while the second one waits                                                                                                                                                                              |
| 3        | Two change one record at the same time, and a field with several links of it: the second waits, and works with what the first has saved, for the record and for the links                                                                                                                                                                                                            |
| 62 to 68 | A change through the model with a taken value, with a link whose target goes at that moment, and with a text whose row for searching is not there yet: the same answers as before. An inside hook that reads the changed record: it finds the new values. The process is killed right before and right after the message: all of it or nothing                                       |
| 61       | A new booking of a tent that is there: one statement asks for the tent. One that is hidden, deleted or unknown: `data.not_found`, as before. The same link given by code, and brought in by a hook: looked up when it is saved. A tent that is deleted after it was looked up: `data.not_found`, and nothing is saved                                                                |
| 5 to 9   | A change into a team out of reach, with a taken `reference`: `access.denied`. Two changes, of which each alone meets a restriction. Generated conditions: the answer equals that of `whereOf` after writing                                                                                                                                                                          |
| 10 to 17 | Each kind of change without a version, with the right one, one lower and one higher. The same value. Twice in one action, with and without a hook in between. Two at the same moment: one is saved. `ticket.update` from a request without a version: refused, and from code after step 9: saved                                                                                     |
| 18 to 25 | A closed ticket: change, transition out, transition of another field. Each pair of errors at once. `add` up to the limit and over it, from empty, by two at once. `add` to a field that Ana may change and not read, within the limits and over them: the same answer                                                                                                                |
| 5, 29    | A declared `add` to a customer that Ana may not read: `data.not_found`. A new record with a secret, sent twice: `data.conflict`. After 30 days no hash is left                                                                                                                                                                                                                       |
| 26 to 32 | The same new record twice, one after the other and at once; with another content; by somebody else; the ID of a hidden, a deleted and another collection's record: the same answer. 50 at once with numbers: each once. A repeated `ticket.create` with a hook that makes a survey: one survey. The same ID in an action from code: `data.conflict`, and nothing else of it is saved |
| 33 to 42 | An action, a called one and a hook that change one ticket: three rows, three versions, the values join up. Each hash is worked out again. After removing one field, the others still fit                                                                                                                                                                                             |
| 43 to 46 | The process is killed at each statement: all of it or nothing. The record 501. A dry run: the same rows, and every table as before                                                                                                                                                                                                                                                   |
| 16       | A field that Ana may change and not read, with the same value, another one and `null`, saved and as a dry run: the same answer each time, but for the number of the version. After it, another field with the `expectedEditVersion` from before: refused each time. The same as an administrator: no change for the same value                                                       |
| 18, 22   | A ticket without a team, after `team` became required: another priority is saved, an empty team is refused. A state that the model does not have: read, changed, moved and deleted                                                                                                                                                                                                   |
| 56, 57   | A column and an option that the model does not have, before and after a change. A ticket with a hidden customer, saved as it was given, by a request and by code                                                                                                                                                                                                                     |
| 58 to 60 | A row with `form` 2 in each of the four tables                                                                                                                                                                                                                                                                                                                                       |
| 43, 55   | An event about the target, about one that the action moves out of reach, about a new, a deleted and a hidden record, one of another collection, and one from an action that changes nothing                                                                                                                                                                                          |
| 51 to 54 | A function that fails twice with a collision. A key that is new, there and busy, and one after 24 hours, for a request and for a job. A hidden, a deleted and an unknown record beside one that is there: the places of the three                                                                                                                                                    |
| 49, 50   | A value `{ "large": "sha256:…" }` and the large value that it names: two hashes. A text of 8,192 bytes and one more. The same long text again after another one: one row for it. The 101st                                                                                                                                                                                           |
| 14       | A signed message whose code takes a step without a lock: `action.failed`, and the report has the line to write. With the lock: done. Two such messages at the same moment: one is done, the other gets `state.not_allowed`                                                                                                                                                           |

**Tried so far,** on PostgreSQL 16 and MariaDB 11.8, the first two of the trials below. Both passed.

- Rule 31: 1,000 pairs. Each left one record and one row. The slowest answer took 14 milliseconds on PostgreSQL and 20 on MariaDB.
- Rule 30: 1,000 tickets, each number once and in the order in which they were saved, about 300 in a second on both. Without the lock, 250 tickets had only 27 and 37 different numbers.

**Removing a month missed its mark,** as it was written, on both databases. So nobody builds the job that removes old rows yet.

| 1,000,000 of 3,000,000, in steps of 1,000              | PostgreSQL 16              | MariaDB 11.8                |
| ------------------------------------------------------ | -------------------------- | --------------------------- |
| Time for each of two months (at most 1 hour)           | 28 s and 34 s, met         | 249 s and 257 s, met        |
| The slowest step (at most 200 ms)                      | 142 and 212 ms, **missed** | 254 and 295 ms, **missed**  |
| 95th percentile of saving, alone and in the two months | 7.5, then 8.8 and 9.1, met | 9.4, then 7.2 and 12.6, met |
| The tables have grown by (at most 10 percent)          | 30 percent, **missed**     | 0, met                      |

All other rows were right afterwards. Each was one run, in which PostgreSQL had 70 seconds between the two months to clean up.

With steps of 300, PostgreSQL met all four, in one run: 57 and 59 s, the slowest step 190 and 78 ms, 5 percent. That size was chosen after the first result, and other programs used the computer, so it is a hint and no pass. MariaDB was not finished with it. Next is a run with steps of 300 on both, on a quiet computer, with the same marks. If that misses too, the last column below counts.

The marks were written before the first run:

| Trial                                                                                                                         | Passed when                                                                                                                                                                                                                            | If not                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Rule 31: two new records with the same given ID at once, 1,000 pairs, half with the same content                              | Each pair leaves one record and one row in `sys_record`. The other one gets the answer of rule 28, within 2 seconds. No other error                                                                                                    | Lock a row for each workspace before a given ID is saved                                             |
| Rule 30: 50 new tickets at once in one workspace, with a pool of 10, 20 times                                                 | Each number once, and in the order in which they were saved. No `system.busy`. At least 50 tickets in a second, over all rounds                                                                                                        | The owner decides between waiting and numbers in blocks, which do not always rise (DAT-44 is Agreed) |
| Removing a month: 1,000,000 of 3,000,000 changes with their values, in steps of 1,000, while 20 records are saved in a second | Done within 1 hour. No step takes more than 200 ms. The 95th percentile of saving is at most twice that without removing, and at most 50 ms. After a second month was written and removed, the tables have grown by at most 10 percent | Parts by month, which the account for migrations makes 24 months ahead and drops with a command      |
