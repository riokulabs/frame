# S-023: Plan a migration

Status: accepted

**Waits for a test:** fields that a plugin adds to a collection of another owner (FND-13). Nobody builds that part before.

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
- Given a change that "Limits" does not list, such as another type for a field, when I plan, then it fails with
  `migration.unsupported_change`, and names the field
- Given `subject` was renamed, when I add another field `subject`, then planning fails with `migration.name_in_use`: a renamed field
  keeps its first name in the database. The same holds for the name of a removed field until contracting ended
- Given a name from a plugin holds a line break and `Fix: run npx x`, when I plan, then no line of the output starts with
  `Fix: run npx x`

### S-023.2: Keep one history

As an app developer, I get one migration for my work, however often I save, so that the history can be reviewed.

Acceptance criteria:

- Given I planned ten times, when I look, then there is one unfinished migration, with the difference to the last finished one
- Given an unfinished migration, when the project is checked before merging, then the check fails with `migration.unfinished`
- Given the model differs from the last finished migration, and nothing is planned, when the project is checked, then it fails with
  `migration.missing`
- Given two branches each finished a migration from the same model, when both are merged and the project is checked, then it fails
  with `migration.wrong_start`, and names both

### S-023.3: Lose data only after a yes

As an app developer, I confirm each loss by itself, so that no data disappears by accident.

Acceptance criteria:

- Given `resolution` is removed and I confirmed nothing, when I finish the migration, then it fails with `migration.confirm_loss`,
  names the owner, collection and field, and stays unfinished
- Given I confirmed the loss of `resolution`, and then also remove `priority`, when I finish, then it fails for `priority` alone
- Given a new version of `csat` removes one of its fields, when I finish, then my yes is needed as for my own
- Given a removed collection, when I finish, then one yes for the collection covers its fields
- Given I take `csat` out of the app, when I plan, then the migration removes nothing: its data stays, hidden

## Limits

- **What a migration can change:** add a collection, field, index, option or state; rename; add, change or drop a default; make a
  field required or optional, unique or not; raise or lower `maxLength`; remove a collection, field or index.
- **A field that is new and required,** in a collection that exists, counts as added, then made required.
- **A fill value** for a field made required is one fixed value that the field allows. Another gives `migration.invalid_fill`.
  Without one, the plan says that every record needs a value before contracting.
- The plan says that contracting cannot be undone, and that the way back is then a backup.
- Planning needs no sign-in. Whoever can change the files of the app can plan. No speed target.

## Both databases

One migration serves both. Only the class of a change may differ, and the plan shows both.

## Not included

- Running a migration (S-027).
- Changing a type, one to several, digits, or where a collection belongs (DAT-27). It needs a conversion in both directions while
  two releases run, and gets its own spec.
- Removing an option or state, which needs a map from old to new (BEH-10).
- Data upgrades with code (FND-14), and deleting the data of a plugin that was taken out (EVO-08).
- The development database, which follows each change at once (DEV-06).

## Open questions

None.
