# RFC 32: Events and the feed

Status: accepted

Stories: S-060.1 and S-060.2. Being called (S-060.3, S-060.4) needs jobs, and is a later RFC

Decisions used: BEH-02, CON-08, CON-09, CON-16, DAT-13, DAT-24

Decisions added or changed: none. It changes RFC 2, 7, 9, 20, 24, 25 and 27, as listed under "Changes to other RFCs"

## Summary

Each action that changed something leaves one row in `sys_outbox`, in its own transaction (RFC 24). After it was saved, the row gets a **position**: the next number of its workspace. The rows with a position are the feed. A program asks for what came after its mark, and gets events that are made at that moment from the history, with the rights of now.

Nothing about an event is saved twice, and no event holds a value. So a right that ends, and a value that is removed for good, count at once.

## Example

Sync is the program of the warehouse. It may read the Red tickets. First it asks without a mark:

```json
{}
```

```json
{ "entries": [], "next": "v1.kT3…" }
```

Then it loads all tickets. From then on it goes from mark to mark:

```json
{ "after": "v1.kT3…", "names": ["com.example.ticket.closed", "com.example.ticket.updated"] }
```

```json
{
  "entries": [
    {
      "id": "5f0c61de-93a1-8b57-a2c4-0d1e6f7a8b90",
      "name": "com.example.ticket.closed",
      "at": "2027-03-01T09:30:00.000Z",
      "collection": "ticket",
      "record": "0197f0c2-0000-7000-8000-000000000005",
      "version": 9,
      "fields": ["status"],
      "own": false
    },
    {
      "id": "c2b7a914-0e5d-8f36-b81a-7e9d4c3b2a10",
      "gone": true,
      "collection": "ticket",
      "record": "0197f0c2-0000-7000-8000-000000000008"
    }
  ],
  "next": "v1.p9Q…"
}
```

- The second ticket went from Red to Blue, or was deleted. Sync cannot tell which.
- A Blue ticket was closed as well. Nothing here says so.
- Sync asks again at once until the list is empty, and then after a while.

## Rules

### A position for each commit

1. `sys_outbox` has a `position`. It is empty when the action is saved. `sys_feed` has one row for each workspace, with the ID of its feed and the highest position so far.
2. `place` gives positions in a transaction of its own. It locks the row of the workspace in `sys_feed` first. So one server at a time does this for a workspace.
3. It takes the 100 rows without a position whose `at` is the earliest, and then by `commit`.
4. For each of these, it also takes every commit without a position that changed one of its records earlier, that is, the next lower version that has a row in `sys_change`. It goes on until there is no such commit. Clocks of two servers differ, so `at` alone would put version 8 before version 7.
5. A commit gets its position after all that rule 4 found for it. Otherwise the order of rule 3 counts. The numbers go up by one, without a gap.
6. `place` goes on until no row is without a position, or its signal is aborted. A row that is saved meanwhile gets a later position. So nothing ever appears before a position that somebody has read.
7. `place` runs before each question, for at most 2 seconds. Each server also runs it within a second after it saved an action, for that workspace, and never twice at once. If it fails there, that is reported, and the next question or action makes up for it. So a crash loses nothing.

### Asking

8. A question has `after`, `names` and `limit`, all of them optional. `limit` is 1 to 200, by default 200. Another key or form gives `input.invalid`.
9. Without `after`, the list is empty, and `next` is the mark of the end. Whoever loads records after they got this mark misses nothing. Some changes may then come twice, and the version tells it.
10. The answer has the entries after the mark in the order of their positions, at most `limit`, and always a new mark in `next`.
11. A question ends after 5 seconds with what it has found, and with the mark of where it stopped. The answer does not say so, because that would tell of events that the asker may not see.
12. In a commit, the changes come first: by the name of the collection, the record and the version. Then come the events that code and transitions named, in the order of `events`.
13. `names` holds 1 to 100 names as they go out. One that no collection or action of the app has gives `input.invalid`, which names it. A name in a collection that the asker may not read is no mistake, and brings nothing.
14. With `names`, the entries of rule 23 come for each collection that one of the names belongs to.

### Marks

15. A mark holds the ID of the feed, a position, and how many entries of that commit were passed, counting those that the asker may not see. A commit with more than 200 entries can so be read in parts.
16. It is encrypted as in RFC 27 rules 23 and 25, with a key for the purpose `feed-mark`. The workspace is bound to it. If it cannot be decrypted, the answer is `feed.mark_invalid`. So nobody can read from it how much happens in a workspace.
17. It belongs to no person and no question. Somebody else may go on from it, and gets what they may see. `names` may change from one question to the next.
18. A mark of another feed, or with a position above the highest one, gives `feed.restarted`.
19. A mark below what was removed (rule 32) gives `feed.expired`.

### What an entry shows

20. The rights of now count, for each bearer of the asker. No right of its own is needed for the feed.
21. A record that the asker may read now gives its events. Each row of `sys_change` is one: `create` gives `created`, `delete` gives `deleted`, `restore` gives `restored`, and everything else `updated`. An event has the fields of `FeedEvent` below, and nothing more.
22. `fields` has the changed fields that the asker may read now on this record, sorted with `<`. An `updated` without any field left is left out. A field that is no longer in the model does not appear.
23. A record that the asker may not read now, or that is deleted, gives no event. If they could have read it as it was before this commit, and could not as it is after it, one entry says that it is gone. It has the fields of `FeedGone`, and stands where the first change of this record in the commit would.
24. For rule 23, the record before and after is put together from its last values and the old ones in the history, only for the fields that a condition uses. A condition about other records uses these as they are now.
25. A value that rule 24 needs and that is not kept any more counts as "could not have read it". Whoever may read every record of the collection (`wholly`, RFC 25) needs no values, and gets the entry.
26. An event with a name of its own comes only if the asker may read now:
    - the record that it is about (RFC 24 rule 55), and
    - with `everywhere` (RFC 22 rule 35), each field in all that the action may change: what stands under `writes` of the part that emitted it and of the actions that it calls, and so on. For an action of the model, it is what the catalog says it changes.

    Whatever changed this time does not matter. Its `fields` are those of rule 22 for this record in this commit, and may be empty.
27. `own` is true if the asker is the one for whom the action ran. The person, the service, and for an agent the whole chain have to be the same. Which token was used does not matter. For everybody else it is false.
28. The ID of an entry is made of the SHA-256 of the commit, the kind of entry, the record, the version and, for a named event, its place in `events`. Its first 16 bytes become a UUID of version 8. So it is the same each time, for everybody, and tells nothing about the others.

### Names

29. The configuration has `eventPrefix`, such as `com.example`: two or more words with a dot between them, each of lowercase letters, digits and hyphens, at most 100 characters in all. A name that goes out is the prefix, a dot, the name of the collection, a dot and the word: `com.example.ticket.closed`, `com.example.csat.survey.created`.
30. An app with a collection and without a prefix does not start: `app.event_prefix_missing`, with an example. Once another program has learned the names, a new prefix breaks it. So nothing is assumed.

### Keeping and starting anew

31. `feedDays` in the settings of `core` says how long the feed is kept: 1 to 400 days, by default 30. After 90 days the old values are gone (DAT-24), so rule 25 counts more often.
32. `expire` first calls `place`. Then it removes the rows of `sys_outbox` from the lowest position on, as long as `at` is older than that, at most 1,000 in each transaction. `sys_feed` keeps the highest position that was removed.
33. `restart` gives the feed a new ID. Whoever brings a workspace back from a backup, or copies one, calls it before anybody can ask. A mark from before then gives `feed.restarted`.
34. A migration that fills a field stands in the feed like every change.

## Tables and types

On PostgreSQL. In `sys_outbox` of RFC 24, `position` is new:

```sql
ALTER TABLE "sys_outbox" ADD COLUMN "position" bigint;
CREATE INDEX "sys_ix_outbox_position" ON "sys_outbox" ("workspace_id", "position", "at", "commit");

CREATE TABLE "sys_feed" (
  "workspace_id" uuid   NOT NULL,
  "feed"         uuid   NOT NULL,
  "last"         bigint NOT NULL,
  "removed"      bigint NOT NULL,
  PRIMARY KEY ("workspace_id")
);
```

The framework has not been released, so the table is made with the column at once. The row in `sys_feed` is made by the first `place`, with `claim` (RFC 16 rule 70).

In `contracts`:

```ts
export interface FeedQuestion {
  readonly after?: string;
  readonly names?: readonly string[];
  readonly limit?: number;
}
export interface FeedEvent {
  readonly id: string;
  readonly name: string;
  readonly at: string;
  readonly collection: string;
  readonly record: string;
  readonly version: number;
  readonly fields: readonly string[];
  readonly own: boolean;
}
export interface FeedGone {
  readonly id: string;
  readonly gone: true;
  readonly collection: string;
  readonly record: string;
}
export interface FeedPage {
  readonly entries: readonly (FeedEvent | FeedGone)[];
  readonly next: string;
}
```

In `data`:

```ts
export interface Feed {
  ask(workspaceId: string, question: unknown, asking: Asking): Promise<FeedPage>;
  place(workspaceId: string, signal: AbortSignal): Promise<void>;
  expire(workspaceId: string, now: string, signal: AbortSignal): Promise<void>;
  restart(workspaceId: string): Promise<void>;
}
export function makeFeed(options: {
  readonly model: Model;
  readonly tables: readonly Table[];
  readonly access: Access;
  readonly database: Database;
  readonly markKey: CryptoKey; // rule 16: for HKDF, already for this purpose alone
  readonly eventPrefix: string;
  readonly days: number;
  readonly changes: (part: string) => readonly FieldRef[]; // rule 26: all that an action or a hook may change
  readonly names: readonly string[]; // of all events, without the prefix
}): Feed;
```

`Asking` is that of RFC 27. `actions` calls `place` by rule 7.

```
packages/core/data/src/feed/
  ask.ts  place.ts  order.ts  mark.ts  entries.ts  before-and-after.ts  expire.ts
```

## Errors

| Code                       | When           | What the caller can do                                                              |
| -------------------------- | -------------- | ----------------------------------------------------------------------------------- |
| `input.invalid`            | Rules 8 and 13 | Correct what it names                                                               |
| `feed.mark_invalid`        | Rule 16        | Send the mark as it came. If it is lost, ask without one and load the records again |
| `feed.expired`             | Rule 19        | Ask without a mark, and load the records again                                      |
| `feed.restarted`           | Rule 18        | The same                                                                            |
| `app.event_prefix_missing` | Rule 30        | For the developer: add `eventPrefix` to `app.config.json`, such as `com.example`    |
| `app.invalid_config`       | Rule 29        | For the developer: correct the form of `eventPrefix`                                |

An error of a mark is told before the question is worked on, and after the check of its form.

## Security and tenancy

- **A hidden event leaves no trace:** not in the list, not in the mark (rules 11, 15 and 16), and no gap in a number, because no number goes out. How long the answer takes tells that much was looked at. That holds for a list of records as well (RFC 27).
- **The name of an event** could tell what a hidden field holds. Rule 26 goes by what the action may change, not by what it did change.
- **What rule 26 does not cover:** an action may also change a record of another collection that the asker may not read, while they may read its fields on others. The name then tells no more than that the action ran.
- **"Gone"** gives the ID of a record that the asker could have read. It does not say whether it was deleted or hidden.
- **A value that was removed for good** never was in the feed. If a condition needed it, a program may not hear that its copy has to go (rule 25). Whoever removes a person's data for good has to tell such programs in another way, as TRU-08 will have to say.
- **A change of rights** is no event (S-060). A program keeps what it had until the record changes.
- **Workspaces:** each statement names one, the mark is bound to one, and `place` works for one. No call looks at several.
- **A database that was brought back as a whole,** without `restart`, is noticed only as long as the mark is above the highest position. After that, a program would miss events without a word. So the guide for restoring has `restart` as a step.
- **Two at the same moment:** two servers that place wait for each other at rule 2. Two questions with one mark get the same.

## Changes to other RFCs

- **RFC 2 and 7:** the feed has no table of its own, and no `relay` process fills it. An event is not saved in the form of CloudEvents: whoever sends one out puts it into that form.
- **RFC 9:** the configuration may have `eventPrefix` (rules 29 and 30).
- **RFC 20:** the settings of `core` have `feedDays`.
- **RFC 24:** `sys_outbox` has `position`, with an index.
- **RFC 25:** `removeValues` needs to do nothing for the feed.
- **RFC 27:** `core.appKey` has one more purpose, `feed-mark`.

## What we did not choose, and why

| Alternative                                  | Why not                                                                                                                                                                |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A number when the action is saved            | Nobody would have to place anything. But all actions of a workspace would wait for each other, or a slow one would appear before a mark that was already read (CON-09) |
| The time as the mark                         | Clocks differ, and a slow action is saved after a later one. Both lose events                                                                                          |
| One process that places for all workspaces   | It needs a call over all workspaces, somebody who notices when it stops, and a time to wait. Whoever asks can do it at that moment                                     |
| Saving each event, ready to send             | Reading would be simpler. But the rights of that moment would count, and a value removed for good would have to be looked for there too                                |
| Saying that the list was cut after 5 seconds | A program would know at once that it has to go on. But whoever sees nothing would learn that something happened                                                        |
| `gone` with the reason                       | Useful for a program. But "hidden" tells that the ticket is still there                                                                                                |
| A prefix made from the name of the app       | Nothing to set. But other programs hold on to these names, and an app is renamed more easily than a domain                                                             |

## Left out

- Being called, signing, and trying again: S-060.3 and S-060.4, after the RFC on jobs.
- What a plugin does after an event. The commit record has the asker with the whole chain (RFC 24 rule 34), so what an agent set off can count as the agent there.
- When `expire` runs: the RFC on jobs. Until then nothing is removed.
- The address over HTTP, and the form of CloudEvents: the RFC on REST.
- Pages that change by themselves.

## How to test it

On both databases, except for rules 8, 13, 15 to 17 and 28 to 30.

| Rules        | Test                                                                                                                                                                                                                                            |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 7       | 1,000 actions at once on few records, on servers whose clocks differ by a second, some slow, with a reader beside them. A backlog first, then `place`. A server stops between saving and placing. The versions have gaps                        |
| 9            | A mark, then loading, with actions in between: each change is in one of the two                                                                                                                                                                 |
| 10 to 12, 15 | An action with 500 changes and three named events, read 200 at a time, and one at a time                                                                                                                                                        |
| 11           | 100,000 commits that the asker may not see, and one that they may at the end: found after some questions, and no answer differs from one where nothing happened                                                                                 |
| 16 to 19     | A changed mark, one of another workspace, of another feed, too old, too high, and one of a list of records                                                                                                                                      |
| 20 to 25     | Red to Blue, Blue to Red, there and back in one action and in two, deleted, restored, made and deleted in one action. The same after a right was lost, and after the value of `team` was removed. Each as Sync and as somebody who may read all |
| 22, 26       | Only a hidden field changed. A named event whose action may change a hidden field, by itself, through a called action, and from a hook                                                                                                          |
| 27           | The same person with a browser and a token. An agent of this person. Two agents of one chain                                                                                                                                                    |
| 28           | The same question twice, and by two askers: the same IDs. Written out for one case                                                                                                                                                              |
| 31 to 33     | A row that is a day too old and one that is not, one without a position, and a mark on each side of what was removed                                                                                                                            |

A test with marked values in every field looks through each answer: no value is ever in it.

**Tried,** with plain statements on PostgreSQL 16 and MariaDB 11.8, each with one processor:

- **Rules 2 to 6:** 12 writers on 30 records, clocks up to 1.2 seconds apart, gaps in the versions, two servers that place and one that reads. About 1,500 to 3,400 commits in each run: each has one position, each was read once, and no version is out of order. Without rule 4, about three of four were. When `place` kept up, half of the commits had a position after 20 milliseconds on PostgreSQL. A run on MariaDB on a busy computer took 1.2 seconds.
- **The statement of rule 4** has to look up each record's lower version by itself. As one join, PostgreSQL chose a plan that took 4 seconds for a batch while its statistics were still those of an empty table.
- **Rule 11:** a question that has to look at 100,000 commits, of which 1 in 100 may be seen, took 3.4 seconds on PostgreSQL and 1.1 on MariaDB, without rule 24.

**Not tried:** rule 24 for a record with 10,000 changes: passed when it takes less than 100 milliseconds. Two servers of a Galera cluster that place at once: passed when each commit has one position, and none is out of order. Both come before that part is built.

## Changes

None.
