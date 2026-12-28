# RFC 18: Planning a migration

Status: accepted

Stories: S-023.1 to S-023.3, without the fields that a plugin adds to a collection of another owner

Decisions used: DAT-02, DAT-05, DAT-27, DAT-45, FND-14, FND-16, EVO-08, CON-16

Decisions added or changed: none

## Summary

A migration is a file in the app. It lists what changes between two models (RFC 13) by ID, and holds no SQL. `planMigration` writes it without a database, and `finishMigration` closes it once each loss has a yes. RFC 19 runs it.

## Example

The next release adds `dueAt` to `ticket`, renames `subject` to `title`, makes `team` required and removes `resolution`:

```ts
const planned = await planMigration("/srv/helpdesk", model, packages);
// changes: add dueAt, rename subject, require team, remove resolution
await finishMigration("/srv/helpdesk", { slug: "due-dates" });
// migration.confirm_loss: app, ticket, resolution
await planMigration("/srv/helpdesk", model, packages, {
  confirm: [{ collection: ticket, field: resolution, change: "remove" }],
});
await finishMigration("/srv/helpdesk", { slug: "due-dates" }); // migrations/20261222103000-due-dates.json
```

## Rules

### The files

1. A finished migration is `migrations/<UTC time>-<slug>.json` in the folder of the app. The time has 14 digits. The slug has 1 to 40 small letters, digits and hyphens.
2. The unfinished one is `migrations/next.json`. So there is one at most.
3. A file holds `format`, which is 1, `after`, `changes`, `adopted`, `packages`, `model`, `hidden`, and once it is finished `hash`, in this order. It is written as in RFC 15 rules 8 to 11.
4. `after` is the `hash` of the migration before it, and `null` for the first. The order of the migrations follows from it, never from the names of the files.
5. `model` is the whole model after the migration. `hidden` holds the collections of disabled plugins, as they were last stored, except for `pointedAtBy`: that is worked out anew for all of them whenever a collection comes or goes (RFC 13 rule 75).
6. `hash` is made as in RFC 13 rule 31 from the content without `hash`.
7. A file is written beside its place and then renamed. After a crash there is the old one or the new one.
8. Two files with the same `after` give `migration.wrong_start`, which names both. So does an `after` that no file has.
9. A finished file whose content does not fit its `hash` gives `migration.changed`.

### Planning

10. `planMigration` compares the model with the `model` of the last finished migration, by owner and ID. No database is asked.
11. Every difference between the two is in `changes`. Applying these to the old model gives the new one.
12. A difference that the limits of S-023 do not allow gives `migration.unsupported_change`, with all of them at once.
13. Each change names the owner, collection, field, state, option or index, the part in which it runs, and its cost for each engine: `nothing`, `instant`, `every-record` or `removes`. For an index, `part` names its fields. One that a plugin added stands there with its owner, such as `csat.fld_cs_skp`, so that two plugins with the same ID are told apart.
14. A name that another ID had in any earlier migration gives `migration.name_in_use`. That holds for collections, fields and the ID of what was removed.
    It also holds for a column: a new field whose column (RFC 13 rules 59 and 60) belongs or belonged to another field of the table gives the same. So `teamId` cannot follow a relation `team`: both have `team_id`, and the old one still stands until contracting.
    And it holds for the ID of an entry of `takes`, which cannot move to another collection either (RFC 40 rule 29).
15. A new plan replaces `next.json`. The yeses and fill values in it are kept for the changes that are still the same. The removal of a collection is the same only if it removes the same fields.
16. Without a difference, `next.json` is removed.
17. A plugin that is not enabled any more moves its collections from `model` to `hidden`. That is one change for each collection, and no loss. `packages` says which are enabled. An enabled plugin that no longer has a collection removes it, also its last one, and that is a loss.
18. A plugin that comes back is compared with `hidden`.
19. `storedNames(history)` gives the name that a collection or field had in the migration that added it. RFC 17 rule 3 uses it.
20. A new `state` field counts as required, with its `initial` as fill value.
21. A new `number` field in a collection that exists gives `migration.unsupported_change`: nobody has said in which order the old records get their numbers.
    An entry of `takes` that is new or gone is a change too. One that names other fields than before gives `migration.unsupported_change` (RFC 40 rule 29).

22. Until contracting, the old columns and indexes stand beside the new ones. If the two together pass the sizes of RFC 13 rules 51 and 52, or the 63 indexes or the weight or the declared length of RFC 17 rules 15 and 27, planning gives `migration.too_large`. A `string` counts with the width that its column has after this migration (RFC 17 rule 31), and not with that of today's `max`. That holds for the fields that stay as well, also when nothing is removed. An index that this migration removes counts with these widths too, because it stands on the wider columns until contracting. If all would fit by today's `max`, the message says so: it names the fields whose columns stay wide, says that a smaller `max` changes nothing for them, and gives as ways out a smaller `max` or a `text` for what this migration adds or makes wider, or a second collection.

### Finishing and checking

23. `finishMigration` gives `migration.confirm_loss` for each change that loses data and has no yes. Which these are is in S-023.3.
24. A yes for a removed collection covers its fields.
25. A yes for a change that is not in the plan gives `migration.unknown_change`.
26. A fill value that S-023 does not allow gives `migration.invalid_fill`.
    `finishMigration` gives `migration.wrong_start` when another migration was finished since the plan. If the last finished one is this plan already, because the process ended before `next.json` was removed, it only removes that.
27. `checkHistory` gives `migration.unfinished` when `next.json` is there, and `migration.missing` when it is not and the model differs from the last finished one. It also gives the problems of rules 8 and 9.

### Whose data it is

28. `planMigration` gets the key and package of every enabled plugin. The file keeps those that have a collection in `model` or `hidden`. The model itself does not have it (RFC 13 rule 70).
29. When a key has another package than in the last finished migration, that is a difference. It stands in `adopted`, also when nothing else changed: the key, the old package and the new one.
30. `finishMigration` gives `migration.confirm_package`, which names both, until there is a yes for it. This is also the way for a fork (FND-16). Without it, any package with the key of a disabled plugin would get its records.

### A file from somebody else

31. Reading checks more than the hash, because whoever writes a file can calculate that too. `model` and `hidden` pass `checkModel` (RFC 13 rules 74 to 76), and `changes` and `adopted` are worked out again from the migration before and this one. They have to be the same, also `loss` and `from`, apart from the yeses and fill values. `cost` and `runs` are not compared, and nothing is decided by those in a finished file: a later version may know a cheaper way. Otherwise it gives `migration.invalid_file`.
32. A finished file in which a loss or another package has no yes gives the error of rule 23 or 30.

## Tables and types

No tables.

```ts
export type Cost = "nothing" | "instant" | "every-record" | "removes";
export type ChangeKind = "add" | "rename" | "remove" | "require" | "default" | "limit" | "rule" | "hide" | "show";
export interface ChangeRef {
  readonly collection: Ref;
  readonly field?: Ref;
  readonly part?: string; // a state, an option, the columns of an index, or the key of a rule such as "onDelete"
  readonly change: ChangeKind;
}
export interface Change extends ChangeRef {
  readonly from?: Json;
  readonly to?: Json;
  readonly runs: readonly ("expand" | "contract")[];
  readonly cost: Readonly<Record<Engine, Cost>>;
  readonly loss: boolean;
  readonly confirmed?: true;
  readonly fill?: Json;
}
export interface Adopted {
  readonly key: string;
  readonly from: string;
  readonly to: string;
  readonly confirmed?: true;
}
export interface Migration {
  readonly format: 1;
  readonly after: string | null;
  readonly changes: readonly Change[];
  readonly adopted: readonly Adopted[];
  readonly packages: Readonly<Record<string, string>>; // the key of a plugin and its package
  readonly model: Model;
  readonly hidden: readonly Collection[];
  readonly hash?: string;
}
export interface History {
  readonly finished: readonly { readonly name: string; readonly migration: Migration }[]; // in their order
  readonly next?: Migration;
}
export interface Answers {
  readonly confirm?: readonly ChangeRef[];
  readonly adopt?: readonly { readonly key: string; readonly to: string }[];
  readonly fill?: readonly { readonly collection: Ref; readonly field: Ref; readonly value: Json }[];
}
export type Outcome<T> =
  ({ readonly ok: true } & T) | { readonly ok: false; readonly problems: readonly MigrationProblem[] };

export function readHistory(folder: string): Promise<Outcome<{ readonly history: History }>>;
export function planMigration(
  folder: string,
  model: Model,
  packages: Readonly<Record<string, string>>,
  answers?: Answers,
): Promise<Outcome<{ readonly migration?: Migration }>>;
export function finishMigration(
  folder: string,
  options: { readonly slug: string },
): Promise<Outcome<{ readonly file: string }>>;
export function checkHistory(
  folder: string,
  model: Model,
  packages: Readonly<Record<string, string>>,
): Promise<readonly MigrationProblem[]>;
export function storedNames(history: History): StoredNames;
```

`Ref`, `Model` and `Collection` are those of RFC 13, `Json` that of RFC 8, `Engine` that of RFC 16 and `StoredNames` that of RFC 17. `MigrationProblem` has `code`, `message`, `where` and `fix`, as in RFC 13.

```
packages/core/database/src/
  plan/  plan.ts  history.ts  compare.ts  losses.ts  cost.ts
```

## Errors

| Code                           | When                    | What the person can do                                                                                      |
| ------------------------------ | ----------------------- | ----------------------------------------------------------------------------------------------------------- |
| `migration.unsupported_change` | Rules 12 and 21         | Take the change back, or add a new field                                                                    |
| `migration.too_large`          | Rule 22, RFC 19 rule 28 | Contract first. Or remove now, and add in a later migration. If old columns are too wide: what rule 22 says |
| `migration.name_in_use`        | Rule 14                 | Choose another name. It says who had it                                                                     |
| `migration.confirm_loss`       | Rule 23                 | Say yes to this change, or take it back                                                                     |
| `migration.unknown_change`     | Rule 25                 | Say yes to one of the changes that it lists                                                                 |
| `migration.invalid_fill`       | Rule 26                 | Give a value that the field allows, or none                                                                 |
| `migration.unfinished`         | Rule 27                 | Finish it                                                                                                   |
| `migration.missing`            | Rule 27                 | Plan and finish                                                                                             |
| `migration.wrong_start`        | Rule 8, RFC 19 rule 27  | Take one of the two files away and plan again                                                               |
| `migration.confirm_package`    | Rule 30                 | Say yes, if this package may have the records of the other one. Otherwise take it out                       |
| `migration.invalid_file`       | Rule 31, RFC 19 rule 57 | Plan and finish again. It names the place                                                                   |
| `migration.changed`            | Rule 9, RFC 19 rule 27  | Bring the file back from Git, or plan and finish again                                                      |

## Security and tenancy

- **Who may do this:** whoever can change the files of the app. There is no sign-in.
- **A plugin** brings a model, never SQL. Rules 28 to 30 keep another package with its key away from its records. What it removes needs the yes of the app developer.
- **Text of a plugin** in a plan follows RFC 8 rules 38 and 39.
- **A hash is no signature.** It shows a mistake, not an attack: whoever changes a file can calculate it again.
- **A crash:** rule 7. **Two branches at once:** rule 8.

## What we did not choose, and why

| Alternative                                    | Why not                                                                                                               |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| SQL in the file                                | Two files for two databases, and a fault in our SQL would stay in every finished file                                 |
| One file with the model, beside the migrations | An older migration could not be contracted any more: its model is gone. The price is a copy of the model in each file |
| Ordering by the name of the file               | A branch that lives for a week would come in before what is there already                                             |

## How to test it

| Rules    | Test                                                                                                                                                                                                                                                                    |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 27  | Files in a temporary folder. The example, each line of "What is stored" and one of each refused change. Model A, then B, then A again, then C                                                                                                                           |
| 11       | Generated: two models that differ at random. The changes, applied to the first, give the second                                                                                                                                                                         |
| 28 to 30 | `csat` is disabled, and another package with that key comes: no plan without a yes. The same with an enabled plugin, and with the same package again. An enabled `csat` without its last collection. `csat` disabled, then `ticket` removed: the file can be read again |
| 31, 32   | Files with a right hash: a name with a quotation mark, a removal without a yes, the same with `"loss": false`, one that is missing in `changes`                                                                                                                         |

## Left out

- Fields that a plugin adds to a collection of another owner (FND-13).
- Naming the roles that get a new field (S-023.1, S-025.3). `database` knows no roles, so the RFC on access brings it.
- Changing a type, and upgrades with code (S-023).
- The commands that call these functions.
- What a fork has to say about itself, and what the plan shows of it (S-065). Rule 30 already asks for the yes to the stored data.
- Files (S-058), as in RFC 17. For relations to several records, [RFC 67](./0067-fields-with-several-links.md) says it.
