# RFC 29: Relations to several records

Status: accepted

Stories: S-054.2 to S-054.4. S-054.1 is in RFC 13, 17 and 18

Decisions used: DAT-06, DAT-16, DAT-18, AUT-02, AUT-06, AUT-08

Decisions added or changed: none. It changes RFC 21, 24, 25 and 27, as listed under "Changes to other RFCs"

## Summary

A service runs on several devices. The links stand in a table of their own (RFC 17 rules 28 to 35), but they belong to the service: whoever adds one changes the service, and nobody else.

Two people can each add a device at the same moment, and both links stay. Whoever sends the whole list replaces it, so that needs the version that they saw. A link to a device that somebody may not see is never touched by them, and they learn only that there are others.

## Example

Ana reads a service that runs on three devices. One of them she may not see:

```json
{ "id": "0197…", "version": 7, "name": "Mail", "devices": { "ids": ["0191…", "0192…"], "more": false, "others": true } }
```

She adds one, and needs no version for that:

```ts
await ctx.data.service.update(id, { devices: { add: ["0193…"] } });
```

The service now has version 8, and still the `edit_version` of before. So Tom, who had it open, can save its new name.

If she sends `{ "devices": ["0191…"] }` with `version` 8, then `0192…` and `0193…` go. The device that she may not see stays.

## Rules

### Saving

1. The value of such a field has the forms of RFC 14 rules 71 to 73. In code they are the same.
2. Each ID that is named, to add, to remove or in a whole list, has to be one that each bearer may read. Otherwise it is `data.not_found`, which names the input field. That is the same for a hidden record, a deleted one and one that never was, and comes before anything is said on whether it is linked.
3. The record that has the field is locked as in RFC 24 rule 2. The records that it points to are not. If one of them is deleted at that moment, the foreign key refuses, and RFC 24 rule 48 gives `data.not_found`.
4. The links are read after the lock. What has to change is worked out from them: a link that is there is not added again, and one that is not there is not removed.
5. An object with `add` or `remove` is not a replacing change (RFC 24 rule 11). It raises `version`, and not `edit_version`.
6. A whole list is a replacing change. It needs `version` itself. With `expectedEditVersion` alone, or with neither, the answer is `data.version_required`. RFC 24 rule 14 holds for it in code.
7. A whole list removes those links that are not in it and whose target each bearer may read. All others stay, and no answer says so.
8. If no link changes, RFC 24 rule 16 holds: nothing is written. The rights are tested all the same (RFC 24 rule 9).
9. If a transition requires the field, at least one link has to be there afterwards. Hidden ones count.
10. A record has at most 1,000 links in one field, hidden ones included. A change that adds one and ends above that gives `data.too_many_links`, which names the limit. It is the last error in the order of S-049.
11. For the comparison of RFC 24 rule 29, a list is first put into the order of its IDs.

### Rights

12. The conditions of a grant or a restriction see all links, hidden ones too. A link whose target is gone counts as one of which nothing is known: `every` and `none` are then unknown, and `some` is true only if another target fits. That also holds for a deleted record, whose links are those in its row of `sys_trash`. Otherwise deleting a device could open a service that it kept closed. With no link, `some`, `every` and `none` are unknown (RFC 21 rule 13), so they open nothing.
13. For the test before and after the change (RFC 24 rule 5), one statement asks for each condition inside `some`, `every` or `none` which of the targets fit it. It takes those that are linked and those that will be. Both answers are made from it in memory.
14. The right to change the field is asked on the record that has it. The other side needs only the right to read.

### Reading

15. `get` gives all links whose target each bearer may read, as `{ ids, more, others }`. `more` is then false.
16. In a question, `select` gives the first 25, and `more` says whether there are more that each bearer may read. Whoever wants more of them, or their fields, uses `include` with a `limit`.
17. `others` is true if there is a link to a record that not every bearer may read. It is never a number. `include` of this field gives it too, beside `records` and `more`. An `include` from the other side, such as `service.devices`, never does: there it would tell of a service that somebody may not see.
18. The IDs come in their own order, and those of `include` as its `sort` says.
19. When reading, a link whose target is gone is left out, and does not make `others` true. For rights, rule 12 holds. There are such links only between enabling a plugin and the next contracting (RFC 19 rule 66).

### In conditions and questions

20. For RFC 21, `devices` leads to several records. So `some`, `every` and `none` are allowed, and no comparison, also not `isEmpty`. "Has none that I may see" is `none` with an empty `and`.
21. From the other side, `service.devices` stands for all services with a link to this device, with the same three.
22. In a `filter`, only targets that each bearer may read count (`shown`). In both directions, the field itself has to be readable everywhere (RFC 27 rules 13 and 15). Otherwise the answer is `access.field_not_readable`, for each device alike.
23. A list cannot be sorted, grouped or totalled by such a field: `input.invalid`.
24. An `include` of such a relation counts for the limits of RFC 27 rules 39 and 40 like one from the other side.

### Deleting and restoring

25. `restrict` and `unlink` hold as in RFC 25 rule 1. For `unlink`, each record that loses a link is locked and counts (RFC 25 rule 5). It loses this link only, and `version` alone rises.
26. A row in `sys_trash_link` names the target, so it serves here as it is.
27. When a record with such a field is deleted, its row in `sys_trash` holds the IDs of all its links. Then the links are removed, and the record after them. The targets do not change.
28. A link from `sys_trash_link` comes back if its record is there, no whole list replaced the field since, and the field has no later mark (RFC 25 rule 36). Other links that came or went since do not matter. `version` alone rises. The limit of rule 10 is not asked. If a condition uses the field, the rights of RFC 25 rules 13 and 22 are asked, because the record may come back with fewer links.
29. A record that is restored gets back those links whose target is there. The entry of RFC 25 rule 28 names the field if one is missing, without a number.
30. When values are removed for good (RFC 25 rules 36 to 42), the links of a record that is there stay. Those of a record in an append-only collection go, and those of a deleted one go from `sys_trash`.

### History

31. An entry has the added and the removed links, two lists of IDs, also after a whole list. A run of changes (RFC 24 rule 35) gives only what differs in the end.
32. In `sys_change`, `fields` has for a whole list `{ "hash": "sha256:…", "whole": true }` in place of the hash alone. Rule 28 needs that, and it stays when the values go.
33. Whoever reads the history sees the IDs that each bearer may read today. For all others there is one mark in each of the two lists, without a number.
34. The other side gets no entry and no new version.

### Hooks

35. A hook gets such a field in the forms that its readers would: before and after as in rule 15, and in a list of changes as in rule 31, with the mark of rule 33 for the rest. It never gets the ID of a record that its bearers may not read.

## Tables and types

No tables: those are in RFC 17. In `contracts`:

```ts
export interface Links {
  readonly ids: readonly string[];
  readonly more: boolean;
  readonly others: boolean;
}
export type LinksInput = readonly string[] | { readonly add?: readonly string[]; readonly remove?: readonly string[] };
export interface LinksChange {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly othersAdded: boolean;
  readonly othersRemoved: boolean;
}
```

In RFC 27, a field of a `FoundRecord` can also be `Links`, and an included one has `others?: boolean` beside `records` and `more`. In RFC 21, `Way` has the same form as before.

```
packages/core/data/src/links/
  read-links.ts  change-links.ts  link-rights.ts
```

## Errors

| Code                        | When               | What the caller can do                        |
| --------------------------- | ------------------ | --------------------------------------------- |
| `data.not_found`            | Rules 2 and 3      | Name only records that they can see           |
| `data.version_required`     | Rule 6             | Send `version`, or add and remove single ones |
| `data.too_many_links`       | Rule 10            | Remove some first                             |
| `input.invalid`             | Rules 9, 20 and 23 | Correct the named place                       |
| `access.field_denied`       | Rule 14            | Ask for the right to change this field        |
| `access.field_not_readable` | Rule 22            | Leave out this part of the question           |

## Security and tenancy

- **What is hidden:** a person learns that there are links to records that they may not see, and never which or how many. Two things tell a little more, and S-054 accepts the first. Whoever reaches the limit of rule 10 can count the hidden ones. And after somebody removes all that they see, rule 9 lets a transition pass if a hidden one is left, which `others` says anyway.
- **Workspaces:** both foreign keys have `workspace_id`, and each statement ties the table of links as any other (RFC 16 rules 52 to 65).
- **Two at once:** both lock the service, so the second sees the links of the first. Two services with the same device do not wait for each other for long: the foreign key only keeps the device from being deleted.
- **Repeated:** adding again changes nothing (rule 8).
- **A crash halfway:** links, record and history are one transaction.

## Changes to other RFCs

- **RFC 21:** rules 1 and 3 name a relation with `many` beside one from the other side.
- **RFC 24:** rule 32 here for `fields`, and `Links` in what `get` returns.
- **RFC 25:** rules 25 to 30 here. Its rule 25 stays as it is for a relation to one record.
- **RFC 27:** rules 16 to 18, 23 and 24 here.

## What we did not choose, and why

| Alternative                                        | Why not                                                                                                                        |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Adding a link without a new version of the service | No waiting for each other. But the history could not say in which order things happened, and a copy would look current         |
| Locking the devices too                            | Then nothing is deleted at that moment. But everybody who links the same device would wait, and the foreign key does it anyway |
| Refusing a whole list if hidden links exist        | Nobody would be surprised that some stay. But the refusal tells no more than `others`, and nobody could send a list            |
| `isEmpty` for such a field                         | Shorter. But it would have to choose between "none" and "none that I may see", and either surprises somebody                   |

## Left out

- Links to records of any collection (S-068), and files, which have an order (S-058).
- A relation to a global collection (RFC 17 rule 2).
- Data about a link, and trees.

## How to test it

| Rules    | Test                                                                                                                                                                                                                                                                       |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 9   | Two people add at once, 200 times: both links are there. The same with one who deletes the device: either the error or no link. A hidden, a deleted and an unknown ID, each linked or not: one answer, in each form                                                        |
| 5 to 7   | `expectedEditVersion` 7 after single links, and after a whole list. A whole list with a hidden link                                                                                                                                                                        |
| 10       | 999, 1,000 and 1,001, a part of them hidden                                                                                                                                                                                                                                |
| 12 to 14 | A grant with "all in Ana's team": with one in another team, with none, and when the last one goes. A service that was deleted, then its device in the other team: it stays closed, also its history. Generated: before and after equal an answer worked out from all links |
| 15 to 24 | No, one and two hidden ones: the answers are the same but for the IDs. Services of a device, with services whose `devices` Ana may not read. `isEmpty`, `sort` and `groupBy`                                                                                               |
| 25 to 30 | A device with `restrict` and with `unlink`. Deleted and restored, with single changes and with a whole list in between. A service deleted, one of its devices deleted, the service restored                                                                                |
| 31 to 34 | One added and one removed, one of them hidden. A whole list. The history of the device is as before                                                                                                                                                                        |

**Tried so far,** on PostgreSQL 16 and MariaDB 11.8. All three passed:

- 1,000 times two people adding while a third deletes: no other error, and no link to nowhere.
- The services of the one device: at most 8.4 and 5.2 milliseconds.
- A change with a condition over 1,000 links: at most 4.9 and 3.1 milliseconds.

What was asked, on both databases with 100,000 services, each with 5 devices, and one device with 10,000 services:

- Two people who add at once, 1,000 times, while others delete devices. Passed if no answer is an error other than `data.not_found`, and no link points nowhere.
- The services of the one device, a page of 25. Passed below 50 milliseconds.
- A change with a condition over 1,000 links. Passed below 100 milliseconds.

## Changes

None.
