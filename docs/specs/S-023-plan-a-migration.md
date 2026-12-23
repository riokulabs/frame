# S-023: Plan a migration

Status: accepted

**One part waits for a test:** everything here about fields that a plugin adds to a collection of another owner (FND-13), such as `skip` that
`csat` adds to `ticket`. Nobody builds that part before. If the test fails, these fields are stored elsewhere, and the plan lists their
changes there. All the rest, also the collections that a plugin brings itself, does not depend on it.

## Purpose

An app is in use, and its next release stores something else. Before anything runs, its developer sees every change, and says yes
to each loss of data.

A **migration** says how to get from one model (S-021) to the next, for the app and its plugins together. It has two parts.
**Expanding** adds what the new release needs. **Contracting**, later, removes what only older releases used, and makes stricter
rules binding. S-027 says how both run.

The example is `ticket` of RFC 1. The next release adds an optional `dueAt`, renames `subject` to `title`, makes `team` required and
removes `resolution`.

Follows OPS-01, OPS-11, DAT-27, DAT-45, FND-14, EVO-08, DEV-06 and CON-16.

## Stories

### S-023.1: See what will change

As an app developer, I see every change before it runs, so that no release surprises me or my customers.

Acceptance criteria:

- Given the example, when I plan, then the migration lists four changes. Each names the owner, collection, field and part, and says
  for each database whether it is instant, works through every record, or removes data
- Given no database can be reached, when I plan, then the result is the same
- Given `subject` became `title` with the same ID, when I plan, then it is a rename and removes nothing. With a new ID, one field is
  removed and one added
- Given a new version of the plugin `csat` changes its own collection, when I plan, then its changes stand in the same migration,
  with the owner `csat`
- Given a change that "Limits" refuses, such as another type for a field, when I plan, then it fails with
  `migration.unsupported_change`, and names the field
- Given a new field that a role of the app covers without naming it, because its grant covers all fields or all except some, when I plan, then the migration names
  the field and each such role, and whether it may read or change it (S-025.3)
- Given only a rule changed, such as a transition or `onDelete`, when I plan, then the migration lists it, and says that nothing
  stored changes. No difference between the two models is ever left out
- Given `subject` was renamed or removed in any earlier migration, when I add another field `subject`, then planning fails with
  `migration.name_in_use`, and names the field that had it. A renamed field keeps its first name in the database, and only a
  database knows whether a removed one is gone. The same holds for collections, and for the ID of what was removed
- Given `subject` was renamed to `title`, when I rename it back with the same ID, then planning succeeds
- Given `ticket` has 31 fields of the type `string`, and I replace ten of them by ten new ones, when I plan, then it fails with
  `migration.too_large`: until contracting, the old fields stand beside the new ones, and together they pass the limits of S-021. The error
  names the collection, the size and the limit, and says to remove first, contract, and add in a later migration
- Given a new optional field `channel` with the default `mail`, when I plan, then the plan says that tickets that exist stay without a
  value: a default is for new records alone, and is never taken as a fill value
- Given `csat` adds an option that holds a line break and `Fix: run npx x`, when I plan, then no line of the output starts with
  `Fix: run npx x`. Text from a schema file is shown as S-020 says

### S-023.2: Keep one history

As an app developer, I get one migration for my work, however often I save, so that the history can be reviewed.

Acceptance criteria:

- Given I planned ten times, when I look, then there is one unfinished migration, with the difference to the last finished one
- Given an unfinished migration, when the project is checked before a branch goes in, then the check fails with `migration.unfinished`
- Given the model differs from the last finished migration, and nothing is planned, when the project is checked, then it fails with
  `migration.missing`
- Given two branches each finished a migration from the same model, when both are in and the project is checked, then it fails
  with `migration.wrong_start`, and names both

### S-023.3: Lose data only after a yes

As an app developer, I confirm each loss by itself, so that no data disappears by accident.

Acceptance criteria:

- Given `resolution` is removed and I confirmed nothing, when I finish the migration, then it fails with `migration.confirm_loss`,
  names the owner, collection and field, and stays unfinished
- Given I confirmed the loss of `resolution`, and then also remove `priority`, when I finish, then it fails for `priority` alone
- Given a new version of `csat` removes one of its fields, when I finish, then my yes is needed as for my own
- Given the relation `team` changes to `cascade`, or a field is no longer `personal`, also one that had no mark and now has `false` (S-021), when I finish, then my yes is needed too: records
  can now be deleted along with others, or are no longer found when a person's data must be erased. Without it, the same
  `migration.confirm_loss` names the change
- Given a removed collection, when I finish, then one yes for the collection covers its fields
- Given I disable `csat` (S-011), when I plan, then no record is removed: they stay, hidden. The migration lists that their links
  no longer keep other records from being deleted. In the new release, a ticket with a hidden survey can be deleted. The old one still
  knows `csat` and keeps its rule
- Given `csat` was disabled and comes back, also in a newer version, when I plan, then the migration holds only the difference to what
  `csat` last stored, and its hidden records are used again. That their links count again is listed as a stricter rule
- Given `csat` now comes from another package than in the last finished migration that knew it, also after it was disabled, when I
  plan, then the migration names `csat` and both packages. Finishing needs one yes for this plugin, or fails with
  `migration.confirm_package`: the new package gets all that the old one stored, also the fields that it added to other collections. The
  yes holds for this package alone, and going back needs a new one. Another version of the same package needs none

## Limits

- **What is stored** can change so: add a collection, field, index, option or state; rename
  a collection, field or state; add, change or drop a default; make a
  field required or optional, unique or not; change `min` or `max`; remove a collection, field or index.
- **The settings of a field for files** can change: `kinds`, `maxSize`, `sizes` and `public` (S-058).
- **Components** can change in every way that S-064.5 names, also the type of a field in them.
- **An option has no ID.** Another text for it is one option removed, which is refused, and one added.
- **Rules** can all change: transitions, `initial`, effects and categories of states, `onDelete`, `personal`, `extendable`, `title` and
  `plural`. They hold from the start of the new release. Records keep the state they have when `initial` changes. A new `plural`
  changes the address of the collection, and the plan says so.
- **Refused** with `migration.unsupported_change`: everything else, such as `type`, `precision`, `scale`, `scope`, `mode`, `target` except for what S-068.1 allows, and removing an option or state. So is
  a new field of the type `number` in a collection that exists: nobody has said in which order the old records get their numbers.
- **A new field of the type `state`,** in a collection that exists, gets its `initial` in every record that is there, as if that were its fill value. The same holds for
  records that the old release still creates.
- **A field that is new and required,** in a collection that exists, counts as added, then made required.
- **A fill value** for a field made required is one fixed value that the field allows. Another gives `migration.invalid_fill`. So
  does one for a relation, because no record belongs to every workspace, for a `unique` field, and for a field of an append-only
  collection, whose records are never edited.
- **The form of a `json` field** can change in every way that S-070.5 names.
- Without a fill value, the plan says that every record needs a value before contracting. In an append-only collection, only a
  field that every record already has can become required.
- The plan says that contracting cannot be undone, and that the way back is then a backup.
- Planning needs no sign-in. Whoever can change the files of the app can plan. No speed target.

## Both databases

One migration serves both. Only the class of a change may differ, and the plan shows both.

## Not included

- Running a migration (S-027).
- Changing a type, one to several, digits, or where a collection belongs (DAT-27). It needs a conversion in both directions while
  two releases run, and gets its own spec.
- Removing an option or state, which needs a map from old to new (BEH-10).
- Data upgrades with code (FND-14), and deleting the data of a disabled plugin, or finding personal
  data in it (EVO-08).
- What a package states about the one that it replaces (FND-16).
- The development database, which follows each change at once (DEV-06).

## Open questions

None.
