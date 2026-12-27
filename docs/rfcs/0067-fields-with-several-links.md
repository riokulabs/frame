# RFC 67: Fields with several links

Status: accepted

Stories: S-054

Decisions used: DAT-06, AUT-02 (Agreed); DAT-16, DAT-18, DAT-24, AUT-06, AUT-08 (Recommended)

Decisions added or changed: none

## Summary

A relation with `"many": true` points to any number of records. This says where its links are stored, how they are saved and read, what an answer shows of hidden ones, and what becomes of them when a record is deleted. And what a condition on such a field means ([RFC 21](./0021-conditions.md)).

## Example

```json
{
  "id": "fld_devices",
  "name": "devices",
  "type": "relation",
  "target": "device",
  "many": true,
  "onDelete": "unlink",
  "personal": false
}
```

```ts
const { id } = await data.service.create({ name: "Mail", devices: [a, b] });
await data.service.update(id, { devices: { add: [c], remove: [a] } }); // What others change at that moment stays, so it needs no version.

const service = await data.service.get(id, { lock: true });
service.devices; // [b, c]: every one that the caller may see
service.moreHidden; // ["devices"] if there are others, and otherwise undefined
await data.service.update(id, { devices: [c] }); // The whole list. Links to hidden devices stay.

const page = await data.service.find({ include: { devices: { select: ["name"], limit: 5 } } });
page.records[0].devices; // { records: [{ id, version, name }, …], more: false }
```

Which services are down, and who may read one:

```ts
await data.service.find({ where: { devices: some({ status: "down" }) } }); // Of the devices that the caller may see.

// Every device is in my team. A service without any device is not open to them.
allow("service.read", {
  where: ({ record, principal }) => record.devices.every((one) => one.team.in(principal.teams)),
});
// The same, and one without any device as well.
allow("service.read", {
  where: ({ record, principal }) =>
    record.devices.isEmpty().or(record.devices.every((one) => one.team.in(principal.teams))),
});
```

The same with TypeORM, as it is often used with NestJS:

```ts
@ManyToMany(() => Device)
@JoinTable()
devices: Device[];

const service = await this.services.findOne({ where: { id, orgId }, relations: { devices: true } });
service.devices = service.devices.filter((one) => one.id !== a).concat(await this.devices.findOneByOrFail({ id: c, orgId }));
await this.services.save(service); // What somebody else has added since the first line can get lost.
```

There, each query has to name the company, and nothing keeps a link from leading into another one. Nobody hears that a device is hidden, because nothing is.

## Rules

### The table

1. Such a field has no column. It has a table of its own, which `tablesOf` gives right after that of its collection. It counts for none of the limits of RFC 17 rules 15 and 27.
2. Its name is `sys_many_<table>_<hash>`. `<table>` is that of the collection, cut to 40 characters. The hash is made as in RFC 17 rule 19 from `["many", table, column]`, where `column` is the name by RFC 13 rule 59, without `_id`. Both names are the first ones (RFC 17 rule 3), so a new name changes nothing.
3. It has the columns `workspace_id`, `record` and `target`. All three together are the primary key, so no link is there twice.
4. An index on `workspace_id`, `target` and `record` serves the way from the other side.
5. Two foreign keys, on `(workspace_id, record)` and on `(workspace_id, target)`, point to the two collections, with `RESTRICT`. So a link cannot leave its workspace. And a release that does not know the table cannot delete a record whose links it would lose: it hears `migration.release_too_old` (RFC 25 rule 4).
6. A target with the scope `global` stays refused, as for a relation to one (RFC 17 rule 2).

### Migrations

7. A new field adds its table while expanding, with the cost `instant`. Each record begins without links, and a fill value gives `migration.invalid_fill`.
8. A removed field is a loss. Its foreign keys go while expanding (RFC 19 rule 5), and its table while contracting.
9. If a relation to one becomes one to several, or the other way round, planning gives `migration.unsupported_change`.
10. While the plugin of the field is not enabled, the table stays, without its foreign keys. When the plugin comes back, `work.unlink` (RFC 49 rule 28) first removes each link whose target is gone.

### Saving

11. A link is **changed** if it is there after the action and was not before, or the other way round. If none is, and each bearer may read the field, nothing is written (RFC 24 rule 16).
12. If a bearer may not read the field, a whole list counts as a change also if no link is changed (RFC 24 rule 16). The entry in the history then names no link. Otherwise the version would tell them what was linked.
13. `add` and `remove` need the right of each bearer to read the field on the record before, also in code with declared `writes`. Otherwise it is `access.field_denied`, before a link is looked at, as for `add` of a number (RFC 24 rule 24). At the limit of rule 17, the answer would tell of each target whether it is linked.
14. `add` and `remove` raise `version` and not `edit_version`. A whole list raises both.
15. A whole list replaces the links to all targets that each bearer may read. The others stay, and nothing in the answer tells of it but `moreHidden`.
16. `checkInput` refuses a list, an `add` or a `remove` with more than 10,000 IDs, with `input.invalid`. So no request has any number of records looked up. Below that, S-054 says the order: `data.too_many_links` comes last.
17. If a record would have more than 1,000 links after the change, hidden ones included, the answer is `data.too_many_links`. It names the limit, and neither the number nor that links are hidden. An `add` or `remove` after which the record has no more links than before is allowed also above the limit.
18. The number of links counts nowhere towards the 500 records of RFC 24 rule 44: the targets do not change. But one deletion takes at most 25,000 away (rule 40).
19. Wherever links are stored as a list, in the history, in the trash and for the hash of RFC 24 rule 29, they stand in the order of their IDs.
20. A change hook on such a field (RFC 23 rule 22) runs if a link is changed, and also in the case of rule 12. The record before and the one after have the lists of rule 27.
21. For a transition that requires the field, it has a value if any link is there after the change, also a hidden one. So Ana can remove the last device that she sees, and `moreHidden` tells her why that is allowed.

### The history

22. In `sys_change_values`, `old` holds the links that went and `new` those that came, each as a list of IDs. For a new record, `old` is an empty list.
23. If a whole list was part of the change, the field stands in `fields` of `sys_change` as `{ "hash": "sha256:…", "whole": true }`, and otherwise as its hash alone. `whole` is no part of what the hash proves, and it stays there when the values are removed.
24. In an answer, the field has `added` and `removed` in place of `old` and `new`. Both have only targets that the reader may read today. If one is missing for that reason, or because it is gone, the field has `unavailable: true`, once for both lists. If the values are not kept any more, none of the three is there (RFC 25 rule 56).
25. A target whose reading is off in REST (RFC 37 rule 47) counts there as one that the reader may not read.
26. One page of the history gives at most 10,000 IDs of links. It ends before the entry that would pass this, and `more` is true. The first entry is always there.

### Reading

27. `get` and `findOne` give the IDs of all targets that each bearer may read, by their ID. So does the address of one record in REST. Only the record that somebody asked for has them, and none that an `include` brought along.
28. If a record has a link to a target that a bearer may not read, the name of the field stands in `moreHidden`, a list beside `restricted`. It says nothing else, so one hidden link and a hundred look the same. Only a field that the answer gives is named there: with `select: ["name"]`, nothing is looked up for it.
29. A field that stands in `restricted` never stands in `moreHidden`.
30. `find` and `each` give such a field only if `include` names it. A record that an `include` brought along is like one of `find`, also if the relation leads to one record: it has the field only with an `include` of its own. It then has `{ records, more }`, as a relation from the other side, with the `limit` of RFC 27 rule 39 and the bound of RFC 27 rule 40. Without `include`, nothing of the field is there, and neither `restricted` nor `moreHidden` names it. `get` and `findOne` give the same in place of the IDs if their `include` names it (RFC 27 rule 47). In all four, `moreHidden` is there for an included field too, whatever the `where` in the `include` leaves out. _Changed by [RFC 71](./0071-forms-in-code.md) rule 4._
31. `select` in a question that can have several records, and in each `include`, does not take such a field: `input.invalid`, which says that it belongs under `include`. With `get`, `select` takes it.
32. In code, a record of `find` or `each`, or one that an `include` brought along, throws a `TypeError` when such a field is read by its name and `include` did not name it. Otherwise it would look like a record without links.
33. From the other side, `include: { "service.devices": … }` works as for a relation to one. Nothing says that a service is missing. _Changed by [RFC 71](./0071-forms-in-code.md) rule 17._
34. Such a field in `sort`, `groupBy` or `totals`, also on the way to another field, gives `input.invalid`.
35. `moreHidden` is a reserved name of a field (RFC 13 rule 18).

### Conditions

36. A condition uses such a field as a relation, with `some`, `every` or `none`: `{ "relation": "devices", "some": { … } }`. Rules 48 to 61 say what that means.
37. With them, the short form gets `includes(id)`: `find({ where: { devices: includes(device) } })`. It means `{ "relation": "devices", "some": { "field": "id", "op": "eq", "value": device } }`. So a hidden device finds nothing, as one that is not linked.
38. In the short form, such a field also takes `some(values)` and `none(values)`, and both without an argument (RFC 71 rules 10 to 14). Any other value or comparison throws a `TypeError` that names these three.

Also, with the next free numbers:

48. Each link is one related record. What RFC 21 says of a relation from the other side holds for it: its rules 13, 14, 16, 23 and 24.
49. In a rule for access, in a grant and in a restriction alike, every link counts, also one to a hidden target. Without a link, `some`, `every` and `none` are unknown. So none of them fits, and no `not` of them either. A restriction with `every` alone refuses a record without a link to everybody, so also a new one that gets its links later: `isEmpty()` beside it allows that.
50. In a question, only the links count whose target each bearer may read, as if the others were not there. Without one, `some` does not fit, and `every` and `none` do.
51. `{ "field": "devices", "op": "isEmpty" }` fits if no link counts. In a role that is a record without any link, and it is always true or false. In a question it is one without a link to a target that each bearer may read. Whether there are others is said by `moreHidden`, in a list only with an `include` of the field (rule 30).
52. No other comparison is there for such a field. `eq` and `in` give a fault that names `some` with the field `id`.
53. From the other side, `services` at a device (RFC 71 rule 17) stands for all services with a link to it. In a question, `devices` has to be readable on every service that each bearer may read, as for a relation to one (RFC 27 rule 13). Otherwise it is `access.field_not_readable`, whether anything is linked or not.
54. Such a relation counts as one towards the limits of RFC 21 rule 8 and RFC 22 rule 39, from either side.
55. In a role it is written `related(record, "devices").some((one) => …)`, and so with `every` and `none`. `record.devices.some((one) => …)` means the same. The pages show the first form: in strict TypeScript, `one` has no type in the second one, so it needs `(one: RuleRecord) =>`. `isEmpty()` and `isSet()` stand at the field alone: `record.devices.isEmpty()`. All of them can stand behind relations to one record: `related(record.customer, "devices")`, `record.customer.devices`. Any other word there, `isReadable()` too, gives `access.invalid_rule`, which names the right form. A field of a target that is itself called `some`, `every` or `none` is read with `field(…)`.
56. Where a rule is tested on the record before, the links count that it has once it is locked. On the record after, the whole change counts at once: what `remove` names is gone, what `add` names is there, and a whole list stands in place of the links that it replaces, beside the hidden ones that stay. So the last device can go in the same change that brings another one.
57. If two change the same record at the same moment, the second one is tested on the links that the first has left. What others change at a target meanwhile does not count, as for a relation to one.
58. If a link goes because its target is deleted, the rules for the record that stays are not tested. RFC 25 rule 13 holds in place of that: a condition uses the field, so whoever deletes needs the right to read every such record and to change the field on each.
59. For a record in the trash, its list there counts (rule 40). What is asked about a target that is gone is unknown (RFC 25 rule 22). So `every` and `none` do not fit if one is gone, and `some` fits if one that is there does. `isEmpty` looks at the list alone.
60. In SQL, the table of the links and the target stand together in one `exists`, each tied to the workspace (RFC 21 rules 27 and 28). So no record comes twice. If nothing is asked about the target and all of them count, the table of the links is enough.
61. For the record after, a condition can meet the changed record itself: as the target of its own link, or by a detour through others, from either side. Wherever that is, this record counts with the values and the links that it has after the change. What still stands in the tables of its row and its links never counts beside them (RFC 24 rule 7).

### Deleting and restoring

39. A record that points here through such a field holds back or is unlinked as with a relation to one (RFC 25 rules 1 to 15). To unlink takes this one link away, and raises `version` alone.
40. When a record is deleted, its values in the trash have the list of all its links, and their rows go before the record does.
    - **One deletion takes at most 25,000 links away,** hidden ones included: those of all records that it deletes, and those that rule 39 takes from records that stay. More is `data.too_many_records`, at the same place as the 501st record of RFC 25 rule 5, and before anything is written. The text names both limits, and neither how many links there are nor whose they are.
    - Bringing them back has to fit into the 5 seconds of an action. Measured on a computer in use, in milliseconds on PostgreSQL and MariaDB: a team with 25 services of 1,000 links comes back in 1,600 and 600, and one with 100 devices that 250 other services lost in 2,500 and 1,100. With twice as many links, the second one took 5,000 on PostgreSQL. Not measured on the computers of CI yet.
    - It counts for one deletion, and not for the action.
    - **A record that takes no other along can always be deleted,** whatever it has.
41. When it is restored, each link comes back whose target is there. The entry of the restoring names the others as `removed`. The rows are written once all records of this deletion are back.
42. A link in `sys_trash_link` comes back under the conditions of RFC 25 rule 25, with one difference: of the entries since then, only one with `whole` prevents it.
43. A link that comes back by rule 42 raises `version` alone.
44. Rules 41 and 42 hold also if the record then has more than 1,000 links.
45. When the values of such a field are removed for good, the list in the trash becomes empty (RFC 25 rule 41).
46. While the plugin of the field is not enabled, rule 40 holds as well (RFC 49 rule 33). So no link in the table belongs to a record in the trash.
47. If a record is restored in that time, all its links go back into the table, without a look at their targets. Rule 10 looks at them when the plugin comes back.

## Tables and types

On PostgreSQL. MariaDB has the types of RFC 17 rule 6.

```sql
CREATE TABLE "sys_many_service_115365a8f5" (
  "workspace_id" uuid NOT NULL,
  "record"       uuid NOT NULL,
  "target"       uuid NOT NULL,
  CONSTRAINT "sys_pk_sys_many_service_115365a8f5_e0e1193909" PRIMARY KEY ("workspace_id", "record", "target")
);
CREATE INDEX "sys_ix_sys_many_service_115365a8f5_44782c1c45"
  ON "sys_many_service_115365a8f5" ("workspace_id", "target", "record");
```

```ts
// contracts: `Got` and `FoundRecord` get
readonly moreHidden?: readonly string[];

// a field of a `HistoryEntry` has these in place of `old` and `new`
readonly added?: readonly string[];
readonly removed?: readonly string[];
readonly unavailable?: true;

export const includes: (id: string) => Comparison<readonly string[]>; // rule 37

// conditions: `Way` gets this for the field itself. From the other side it stays `{ from }`, and the model says that the field has several links.
{ readonly links: Ref }
```

## Errors

| Code                           | When                                                      | What to do                                    |
| ------------------------------ | --------------------------------------------------------- | --------------------------------------------- |
| `data.too_many_links`          | Rule 17. It comes last of all errors of a change          | Remove links, or make a collection of its own |
| `data.too_many_records`        | Rule 40, for a deletion                                   | Delete in smaller parts                       |
| `access.field_denied`          | Rule 13                                                   | Ask for the right to read the field           |
| `input.invalid`                | More than 10,000 IDs in one list (rule 16)                | Send fewer                                    |
| `data.not_found`               | A named target is hidden, gone or unknown, linked or not  | Look at the ID                                |
| `data.version_required`        | A whole list without `version` (RFC 24 rule 11)           | Send it, or use `add` and `remove`            |
| `data.append_only`             | `add`, `remove` or a list for a record that never changes | Make a new record                             |
| `migration.unsupported_change` | Rule 9                                                    | Add a second field, and move the values       |

## Security and tenancy

- **The limit of 1,000 tells something.** Whoever may read the field and adds links until rule 17 stops them can work out how many are hidden, and never which. For that they need the right to change the field and enough records of their own to link, and the history names them. S-054 takes this into account. The alternative, a limit only for the links that one may see, has no end for the record as a whole.
- **A role counts what a question leaves out (rules 49 and 50).** If a question counted hidden devices, it would tell of them. If a role left them out, "every device is in my team" would open a service with a device of somebody else.
- **`every` without a link opens nothing** in a role. In most languages it is true there, so the page on roles has to say it, and shows `isEmpty` for those who want it open.
- **A refused change tells something:** if a rule about all devices refuses a change that is right for the visible ones, there is a hidden one that is not. `moreHidden` says already that there is one. A restriction on a relation to one tells as much.
- **A plugin that comes back can open a record.** While it is not enabled, deleting a target does not ask for the rights of RFC 25 rule 13, because its field does not count. When it comes back, the link goes (rule 10), and "every device is in my team" can fit from then on. The page on plugins says so.
- **After values were removed for good,** the list in the trash is empty (rule 45), and `isEmpty` fits. A relation to one does the same. Whoever writes `isEmpty().or(…)` opens such a record to those who have the grant.
- **Two at the same time:** both lock the record (RFC 24 rule 1), so both links are there afterwards.
- **A target that is deleted meanwhile:** the foreign key refuses the link, and the answer is `data.not_found` (RFC 24 rule 48). If the link came first, the deletion begins again and finds it (RFC 25 rule 4).
- **A repeat** adds nothing: rule 11.
- **Code that decides by the list** decides by what its caller may see. `moreHidden` tells it that there is more.

## What we did not choose, and why

| Alternative                                   | Why not                                                                                                                                                                                |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One table for all links                       | No foreign key could hold: the target would be of any collection. And every field would share one index                                                                                |
| A list in a column of the record              | No foreign key, no index from the other side on MariaDB, and two who add at once would replace each other's list                                                                       |
| IDs in `find`, if `select` names the field    | 200 records with 1,000 links are 200,000 IDs. A limit would have to cut the list without a word, or fail on some day because the data grew. `include` has a limit and says `more`      |
| The IDs in `find` always                      | The same, and nobody has asked for them                                                                                                                                                |
| The mark inside the list, or an object for it | Each reader would have to take it out before using the list                                                                                                                            |
| `ON DELETE CASCADE` for the links of a record | A release that does not know the table would delete links without a word, and the trash would lack them                                                                                |
| Comparing the list to see if it was replaced  | `sys_trash_link` knows only that a link went. Whether somebody wanted the list as it is now can be known only from what they sent. A list that changes nothing is not noticed: rule 11 |
| `every` is true without a link in a role      | As in most languages. But a new service without a device would be open to everybody                                                                                                    |
| Hidden devices count in a question too        | "Every device is up" would say of a hidden one that it is down                                                                                                                         |
| `every(values)` in the short form             | `none(…)` with `not` inside says it, and `every` is the name of a job with fixed times (RFC 62)                                                                                        |
| `empty()` in the short form                   | `none()` says it already, from the other side as well                                                                                                                                  |

## How to test it

| Rules           | Test                                                                                                                                                                                                                                                                                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1 to 6          | The table on both databases. A link into another workspace, written past `data`, is refused. A collection and a field with new names keep their table. A collection with 63 indexes and such a field                                                                                                                                                                           |
| 7 to 10, 46, 47 | A new field in a collection with records, a removed one, one that becomes `many`. An older release deletes a record with links. The plugin goes, and one end or the other is deleted, before or after that. It is restored, before or after the plugin comes back                                                                                                              |
| 11 to 15        | One link twice, two people at once, a whole list with a hidden link. Without the right to read the field, with 3 and with 1,000 links: `add`, `remove` and both together give the same for a linked and for an unlinked device, and so does a whole list                                                                                                                       |
| 16 to 21        | 1,000 and 1,001 links, by a list, by `add`, and with one of them hidden. 1,001 IDs with an old `version`, 10,000 and 10,001. A transition that requires the field, with one hidden link, with none, and with a `remove` of the last visible one. A record above the limit loses one link. The hook with one link more, and with none                                           |
| 22 to 26        | A new record, `add` and `remove` together, a list, a list and an `add` in one action. One hidden and two hidden: the same entry. A target that is gone, and one whose reading is off. Entries with 1,000 links each                                                                                                                                                            |
| 27 to 35        | `select` with and without the field, and a hidden link. None, one and two hidden links: the same answer but for the visible ones. A hidden field. `include` with one more than `limit`. The name read in code without `include`. `select`, `sort`, `groupBy` and each total. The way from the device                                                                           |
| 36 to 38        | A linked, an unlinked, a hidden and an unknown device give the same kind of answer. A plain ID, `oneOf` and `empty` throw                                                                                                                                                                                                                                                      |
| 48 to 54, 60    | The generated test of RFC 21, with links to several records from both sides, hidden ones and none at all: read directly, in memory and on both databases, for both kinds. `exists` and `certain` with `none()`, by somebody who may not see every device: refused, also where nothing is asked about a device (RFC 27 rules 49 and 50). By hand: the plan with a million links |
| 55 to 59        | "Every device is in my team": the last one is removed, one of another team is added, a new service without any, and one replaced in a single change. Two people each remove one of the last two. A deleted service with a device that is gone                                                                                                                                  |
| 61              | A rule that comes back to the record: a link to itself, and `record.main.services.none((one) => one.level.eq("critical"))` on a service with its own `main` among its `devices`. Once the level changes, and once the link comes: both are refused. The generated test of RFC 24 with such detours                                                                             |
| 39 to 47        | Both ends deleted, in either order, and restored in either order. Both in one deletion. A record that points to itself. A list, and an `add`, between deleting and restoring. The 1,001st link. The same with values removed for good between. 25,000 links that go in one deletion, and one more                                                                              |
