# S-027: Run a migration

Status: accepted

**Two parts wait for a test.** Nobody builds them before, and all the rest does not depend on them:

- A new index on a table that has records, on a Galera cluster (OPS-11). Until then it is refused there ("Both databases").
- Fields that a plugin adds to a collection of another owner (FND-13), such as `skip` that `csat` adds to `ticket`. If the test fails, they
  are stored elsewhere, and the same rules hold for them there.

## Purpose

People keep working while the schema of their app changes, a run that stops half way goes on, and the release before still works
until its developer decides otherwise.

A **migration** (S-023) runs in two parts. **Expanding** adds what the new release needs. **Contracting** is started separately, later.
It removes what only older releases used, and makes stricter rules binding.

The example is `ticket` of RFC 1 with two million records. The new release adds `dueAt`, renames `subject` to `title`, makes `team`
required and removes `resolution`.

Follows OPS-01, OPS-11, OPS-13, DAT-02, DAT-45, FND-02 and CON-16.

## Stories

### S-027.1: Expand while people work

As an app developer, I can expand during working hours, so that a release needs no night shift.

Acceptance criteria:

- Given tickets are read and written all the time, when I expand, then no request fails because of it
- Given a long transaction holds `ticket`, when a step needs it, then the step gives up after 1 second, so that others go on, and tries again after a pause of 2 seconds that doubles up to 30. After 20 tries it fails with `migration.blocked`. A step that
  keeps nobody waiting, such as building an index on PostgreSQL, may wait for up to 4 minutes
- Given the database could do a step only by copying the table, when it runs, then it fails with `migration.too_slow`, which
  names the reason, and the table is as before
- Given `priority` becomes required with a fill value, when I expand, then each ticket without a priority gets it, also a locked one,
  at most 1,000 in one transaction. A ticket with a priority keeps it
- Given a ticket was filled, when I read its history, then it has an entry with the old and the new value and the cause `migration`,
  and its `version` is higher. The change stands in the feed of the workspace. No subscription and no webhook starts, and no
  permission, hook or guard is asked
- Given a person had that ticket open before it was filled, when they save their change, then it succeeds, unless the save names the full
  `version` (S-022). Filling an empty value does not count as replacing one, so `expectedEditVersion` still fits. With the full `version`,
  the save is refused as after any other change
- Given a run was killed at any point, when I start it again, then the result equals a run without a stop, and no finished step
  runs again. The same holds for contracting
- Given one run is going on, when I start another on the same database, then it fails with `migration.running` and changes nothing.
  60 seconds after a run died, another can start
- Given the database account may not change tables, when I expand, then it fails with `migration.not_allowed` before the first step
- Given fields that an earlier migration removed still stand in the table, because nobody contracted it, when they pass the limits of S-021
  together with the new ones, then expanding fails with `migration.too_large` before the first step, and says to contract first. Planning
  cannot see that, because it needs no database
- Given a migration was edited after it was finished, before or after it ran, when I expand or contract, then it fails with
  `migration.changed`, names it, and changes nothing. It has to be finished again, with a yes for each loss
- Given a migration adds `note`, and the database has a table of that name that no migration made, when I expand, then it fails with
  `migration.unknown_table`, and the table is as before. That holds for the first run and every later one. What a killed run
  left half done is not unknown
- Given an empty database, when I expand, then it has the present schema, and nothing is left to contract

### S-027.2: Run two releases side by side

As an app developer, I can run the old and the new release together, so that I can replace one by the other, or go back.

Acceptance criteria:

- Given the example is expanded, when the old release creates, reads and changes tickets, then all of it works, also without a team
- Given one release changed the title, when the other reads the ticket, then it gets the new text, under its own name for the field
- Given a ticket has a `dueAt`, when the old release changes its priority, then `dueAt` stays
- Given a ticket has an option that only the new release knows, when the old one reads it and changes another field, then it gets
  that option, and the option stays
- Given a ticket is in a state that only the new release knows, when the old one reads it, then it gets the ticket with that state.
  When it changes or deletes the ticket, that fails with `migration.unknown_state`: the state may lock it
- Given a ticket without a team, when the new release changes only its priority, then it succeeds. When it creates a ticket without a
  team, or takes a team away, then that fails: a stricter rule is checked for the fields that a change writes
- Given the history of a ticket holds values of a field that a release does not know, when someone reads it with that release, then
  it says that a field changed, and shows neither its name nor its values: the release does not know who may see them
- Given the database is not expanded, when the new release starts, then it answers no request, reports `migration.not_applied`, and
  waits (S-014)
- Given the database is contracted, when a release from before starts, then it answers none, reports `migration.release_too_old`,
  and ends
- Given one of these holds only for the database of an isolated workspace, when a release starts, then only that workspace is not served
  (S-014)
- Given any release, when its web or worker process starts, then it never changes the schema

### S-027.3: Contract when nobody needs the old

As an app developer, I decide when the way back closes, so that a faulty release can be replaced by the one before.

Acceptance criteria:

- Given a migration was expanded, when any time passes, then nothing is contracted, and all values of `resolution` are there
- Given a process of the old release still runs, when I contract, then it fails with `migration.still_in_use`, and names the release
- Given fewer than 24 hours since expanding ended, when I contract, then it fails with `migration.too_early`, and says from when it
  can run
- Given `priority` has a fill value, and the old release created 50 tickets without one after expanding, when I contract, then these
  are filled first, as in expanding, and contracting goes on
- Given records still break a stricter rule, such as tickets without a team, when I contract, then it fails with `migration.records_left`,
  and nothing is removed. The error gives their number, and the workspace and ID of 20 at most
- Given contracting had already made `team` required in the database when it fails with `migration.records_left` for another field, or is killed, when an older release starts, then it
  reports `migration.release_too_old` and ends, because it could create a ticket without a team. The error says that the way back is closed. The next run goes on from there. If no step had
  changed anything yet, the older release starts as before
- Given none of these, when I contract, then the values of `resolution` are gone, from the tickets and from their history. That it
  changed, when and by whom stays. A removed collection goes in the same way. The database refuses a ticket without a team
- Given two migrations were expanded and none contracted, when I contract, then each is judged by itself, the older one first. It stops
  before the first that cannot go yet, and says which were contracted and why this one was not. If none could go, it fails with the
  code of the reason
- Given it ended, when I look at the record of migrations, then it says what was removed, when, and which yes allowed it

## Limits

- **A stricter rule** binds what the new release writes from its start, and the database after contracting. Until then `unique` is not
  certain.
- **Going back** is possible as far as the release that brought the last contracted migration. One that stopped after its first change counts as contracted here. Contracting cannot be undone.
- **A new access rule** does not bind the old release, which does not know it. The guide for app developers says: first release the
  rule, then rely on it.
- **Backups** keep removed values until they expire.
- **Errors and logs** hold no content of records and no password.
- **Numbers:** 1 second was measured on both databases: everybody else who uses the table waits as long. 20 tries, their pauses, 1,000 records and 24 hours are starting values of the design plan. 60 seconds, 4 minutes and 20 records are
  set here. No target for the length of a run.
- Whoever holds a database account that may change tables can run a migration. There is no sign-in.

## Both databases

The results are the same. After a killed run, half a step may be left on one and not on the other. A Galera cluster stops all writes
during a step: requests wait, and those that it rolled back are repeated. The design names how long. Until the test is done, a new index on a table that has records fails there with `migration.too_slow` too, and the error names the cluster as the reason.

## Not included

- Many databases in waves, and a release that serves a database that is not yet expanded (OPS-10).
- Backup, restore, moving a workspace, and importing.
- Jobs that wait from an older release (OPS-13).
- What S-023 does not include.

## Open questions

None.
