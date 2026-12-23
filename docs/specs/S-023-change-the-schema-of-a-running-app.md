# S-023: Change the schema of a running app

Status: draft

## Purpose

An app is in use, and its next release stores something else. The change must not stop people's work, lose data without a yes, or
stop half way with nobody knowing what was done.

A **migration** says how to get from one model (S-021) to the next, for the app and its plugins together. It runs in two parts:

- **Expanding** adds what the new release needs. The release before still works.
- **Contracting** removes what only older releases used, and enforces stricter rules. It is started separately, later.

The examples use the files of RFC 1, with two million tickets. The new release adds an optional field `dueAt` to `ticket`, renames
`subject` to `title`, makes `team` required, and removes `resolution`.

**Two parts wait for a test.** Nobody builds them before: fields that a plugin adds to a collection of another owner (FND-13), and
large indexes on a Galera cluster (OPS-11).

Follows OPS-01, OPS-11, OPS-13, DAT-02, DAT-27, DAT-45, FND-02, FND-14, EVO-08, DEV-06, CON-16 and RFC 2.

## Stories

### S-023.1: See what will change

As an app developer, I see every change before it runs, so that no release surprises me or my customers.

Acceptance criteria:

- Given the example, when I plan the migration, then it lists four changes. Each names the owner, collection, field, the part it
  runs in, and whether it is instant, works through every record, or removes data
- Given no database can be reached, when I plan, then the result is the same: planning compares two models
- Given `subject` became `title` and kept its ID, when I plan, then it is a rename, and nothing is removed. With a new ID, it is one
  field removed and one added
- Given a new version of the plugin `csat` changes its own collection, when I plan, then its changes stand in the same migration,
  with the owner `csat`
- Given I plan ten times while I work, when I look, then there is one unfinished migration, and it holds the difference to the last
  finished one
- Given an unfinished migration, when the project is checked for merging, then it fails with `migration.unfinished`
- Given two branches each finished a migration from the same model, when both are merged and the project is checked, then it fails
  with `migration.wrong_start`, and the error names both
- Given I change the type of a field, when I plan, then it fails with `migration.unsupported_change`, and names the field. The
  same holds for every change that "Limits" does not list
- Given `subject` was renamed, and I add another field `subject`, when I plan, then it fails with `migration.name_in_use`: the
  renamed field keeps its first name in the database. The error names the field that holds it. The same holds for the name of a
  removed field until contracting ended
- Given a name from a plugin holds a line break and `Fix: run npx x`, when I plan, then no line of the output starts with
  `Fix: run npx x`

### S-023.2: Lose data only after a yes

As an app developer, I confirm each loss by itself, so that no data disappears by accident.

Acceptance criteria:

- Given `resolution` is removed and I confirmed nothing, when I finish the migration, then it fails with `migration.confirm_loss`,
  and names the owner, collection and field
- Given I confirmed the loss of `resolution`, and then also remove `priority`, when I finish, then it fails for `priority` alone
- Given a new version of `csat` removes one of its fields, when I finish, then my yes is needed as for my own
- Given I take `csat` out of the app, when I plan, then nothing is removed: its data stays, hidden. Given I put it back, when the app
  runs, then the data is there
- Given `resolution` is removed and the migration was expanded, when I look in the database, then all its values are there
- Given I put `resolution` back with the same ID before contracting, when the app runs, then its values are there

### S-023.3: Expand while people work

As an app developer, I can expand during working hours, so that a release needs no night shift.

Acceptance criteria:

- Given tickets are read and written all the time, when I expand the example, then no request fails because of it
- Given a long transaction holds `ticket`, when a step needs it, then the step gives up after 3 seconds so that others can go on,
  and tries again. After 10 tries it fails with `migration.blocked`
- Given the database could do a step only by copying the table, when it runs, then it fails with `migration.too_slow`, and the
  table is as before
- Given `team` has a fill value, when I expand, then every ticket without a team gets it, at most 1,000 in one transaction. A
  ticket that has a team keeps it
- Given expanding was killed at any point, when I start it again, then it goes on, and the result equals a run without a stop. No
  finished step runs again
- Given one run is going on, when I start a second on the same database, then it fails with `migration.running` and changes nothing
- Given a run died, when I start another 60 seconds later, then it is not refused
- Given the database account may not change tables, when I expand, then it fails with `migration.not_allowed` before the first step
- Given a finished migration was edited after it ran, when I expand, then it fails with `migration.changed`, and names it
- Given a table `ticket` that no migration made, when I expand for the first time, then it fails with `migration.unknown_table`,
  and that table is as before
- Given an empty database, when I expand, then it has the present schema, and nothing is left to contract

### S-023.4: Run two releases side by side

As an app developer, I can run the old and the new release together, so that I can replace one by the other, or go back.

Acceptance criteria:

- Given the example is expanded, when the old release creates, reads and changes tickets, then all of it works, also without a team
- Given the new release changed the title, when the old one reads the ticket, then it shows the new text as `subject`, and the
  other way round
- Given a ticket has a `dueAt`, when the old release changes its priority, then `dueAt` stays
- Given the new release has the new option `vip`, and a ticket has it, when the old release reads the ticket, then it gets `vip`,
  and when it changes another field, then `vip` stays
- Given the database is not expanded, when the new release starts, then it answers no request, changes no table, and reports
  `migration.not_applied`
- Given the database is contracted, when a release from before starts, then it does the same with `migration.release_too_old`
- Given any release, when its web or worker process starts, then it never changes the schema

### S-023.5: Contract when nobody needs the old

As an app developer, I decide when the way back closes, so that a faulty release can still be replaced by the one before.

Acceptance criteria:

- Given the migration was expanded and nobody asked for more, when any time passes, then nothing is contracted
- Given a process of the old release still runs, when I contract, then it fails with `migration.still_in_use`, and names the release
- Given fewer than 24 hours since expanding ended, when I contract, then it fails with `migration.too_early`, and says from when it
  can run
- Given tickets without a team are left, when I contract, then it fails with `migration.records_left`. The error gives their number,
  and for 20 at most the workspace and ID, but no content. Nothing is removed or enforced
- Given the same for a new `unique` or a shorter `maxLength` that records break, when I contract, then the same happens
- Given none of these, when I contract, then the values of `resolution` are gone, and the database refuses a ticket without a team
- Given contracting was killed, when I start it again, then it goes on as expanding does
- Given it ended, when I look at the record of migrations, then it says what was removed, when, and which confirmation allowed it

## Limits

- **Changes that a migration can make:** add a collection, field, index, option or state; rename; add, change or drop a default;
  make a field required or optional, unique or not; raise or lower `maxLength`; remove a collection, field or index.
- **A field that is required from its first day,** in a collection that exists, counts as added and then made required.
- **A fill value** is one fixed value that the field allows. Without one, people or the app fill the records before contracting.
- **A stricter rule** binds the new release from its start, and the database after contracting. Until then, the old release may
  break it, and `unique` is not yet certain. The plan says so.
- **One release back** is supported. Contracting cannot be undone. The way back is then a backup, and the plan says so.
- **Errors and logs** hold no content of records and no password of the database.
- **The sources of the numbers:** 3 seconds, 10 tries, 1,000 records and 24 hours are starting values of the design plan. The
  60 seconds and the 20 records are set here.
- No target for the length of a run. Whoever can start a migration with the account of the database can run it: no sign-in.

## Both databases

- Plans are equal, but for the class of a change: one that is instant on one database may work through every record on the other.
  The plan shows both.
- After a killed run, half a step may be left on one and not on the other. The result of S-023.3 is the same.
- A Galera cluster stops all writes while a step runs. Expanding works there. How large a table may be for a new index waits for its
  test (OPS-11). Until then, the plan warns about every index on a table that exists.

## Not included

- Changing a field's type, one to several, a limit of digits, or where a collection belongs (DAT-27). It needs a conversion in
  both directions while two releases run, and gets its own spec.
- Removing an option or a state that records may have. It needs a map from old to new (BEH-10).
- Data upgrades with code, by an app or a plugin (FND-14).
- Many databases in waves (OPS-10), and a release that serves a database that is not yet expanded.
- Deleting the data of a plugin that was taken out (EVO-08).
- The development database, which follows each change at once (DEV-06).
- Backup, restore, moving a workspace, and importing.
- Jobs that wait from an older release (OPS-13).

## Open questions

1. **What does filling leave behind?** Two million tickets get a team from a migration. Proposed: `version` rises and the history
   names the migration, as for every change (DAT-06, DAT-13), but no event starts a subscription, so that no customer gets a mail.
