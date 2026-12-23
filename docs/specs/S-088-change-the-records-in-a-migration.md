# S-088: Change the records in a migration

Status: accepted

Decisions used: OPS-01, DAT-01, DAT-02, DAT-05 (Agreed); DAT-27, BEH-10, FND-14 (Recommended)

## Purpose

A release needs the old records in another shape. Until now, a migration (S-023) can give every record one fixed value. For anything else, the app developer writes a program of their own, which may run twice, stop half way, or leave no trace.

A **conversion** says how the new value of one field comes from the record. It is a small piece of code or a map, and belongs to the migration. There are three kinds:

| Kind                    | Example                                        | The app developer gives       |
| ----------------------- | ---------------------------------------------- | ----------------------------- |
| A new field             | `fullName` from `first` and `last`             | the fields it reads, and code |
| Another type            | `hours` was text and becomes a `decimal`       | code in both directions       |
| An option or state goes | `later` becomes `low`; `parked` becomes `open` | a map                         |

As an app developer might write them. The names are an example, and the design decides them:

```ts
fullName: { from: ["first", "last"], to: ({ first, last }) => [first, last].filter(Boolean).join(" ") || null }
hours: { to: (old) => (old === null ? null : old.replace(",", ".")), back: (now) => now }
priority: { options: { later: "low" } }
status: { states: { parked: "open" } }
```

## Stories

### S-088.1: Work out a value from the record

As an app developer, I can fill a new field from others of the same record, so that old records look like new ones.

Acceptance criteria:

- Given the first example and a customer Mia Berg, when I expand, then her `fullName` is `Mia Berg`. Her history has the old and the new value with the cause `migration`. All that S-027.1 says of filling holds here too, also for a locked record, a killed run and a person who has the record open
- Given a conversion, when it runs, then it gets the values of the fields that it names, and nothing else. A field that is missing in the record is `null`
- Given the code works for a long time, when others save the same records, then they do not wait for it. If a field that it reads changed meanwhile, the value is worked out again
- Given a conversion gives `null` and the field may be empty, when I expand, then the field is empty, and the run says how many records had a value to read and now have none
- Given a conversion fails, gives nothing at all, or gives a value that the field does not allow, when I expand, then all other records are done, and the run fails with `migration.records_left`. For each reason, it gives the number, and the workspace and ID of 20 at most. The new release does not start (S-027.2), and the old one goes on
- Given that, when I correct the records in the old release and expand again, then only what is left is done. When I correct the conversion instead and finish the migration again, then every record is worked out anew. A record that gets the value it has is not changed
- Given a conversion was corrected, when the migration was already expanded to its end anywhere, then expanding there fails with `migration.changed`

### S-088.2: Keep both releases right

As an app developer, I can change a type while the old release still runs, so that nobody's work is lost.

Acceptance criteria:

- Given `hours` is expanded, when the new release saves 2.5, then the old one reads `2.5` as text. If the way back fails, or gives a value that the old field does not allow, saving succeeds all the same, and the field is empty for the old release
- Given Tom sets `hours` to `3` in the old release after the record was done, when the new one reads it afterwards, alone or in a list, then it gets 3 and the version of now. The same holds for `fullName` after a change of `last`
- Given Ana opened that ticket in the new release before, when she saves another value for `hours`, then it fails with `data.version_conflict`, which names `hours` (S-049.1). That holds from the moment at which Tom saved
- Given the old release changed such a record, when 1 minute has passed, then the new one has stored the new value by itself, and finds, sorts and counts by it. Until then it does so by the value from before. Nobody has to start anything
- Given an access rule compares such a field, when the old release changed it and the new value is not stored yet, or cannot be converted, then that rule lets nobody see or change the record in the new release
- Given both releases changed `hours`, when either reads it, then the last change counts
- Given a person wrote a `fullName` in the new release, when the old one changes `last` before or after that, then what the person wrote stays
- Given the old release makes a record after expanding, when the new one reads or finds it, then all of this holds for it too
- Given no new release runs, when I expand again or contract, then what the old one changed is done first
- Given the old release writes `about 3`, which cannot be converted, when the new one reads the ticket, then `hours` is empty there, also if the field is required, and never the value from before. The history shows what the old release wrote. A value that the new one saves then counts
- Given a record is left that cannot be converted, when I expand again or contract, then it fails with `migration.records_left`, and nothing is removed. A new release that runs goes on
- Given it is contracted, when anybody reads an entry of the history from before, then it shows the old value as it was. Taking over that value is a change like any other, and fails with `input.invalid` if the field does not allow it now

### S-088.3: Remove an option or a state

As an app developer, I can say what becomes of the records that have it, so that an old word can go.

Acceptance criteria:

- Given the third example, when I expand, then each ticket with `later` has `low`, and the new release offers `later` to nobody
- Given the last example, when I expand, then each parked ticket is `open`. No transition runs: no guard, no permission, no hook and no subscription is asked, and nothing checks what a transition would require
- Given an option or state goes and the map does not name it, or names one that the new release does not have, when I plan, then it fails with `migration.conversion_missing`, and names it
- Given parked tickets go to a state that is new in this release, when I plan, then the plan says that the old release can read these tickets and not change them (S-027.2)
- Given the old release sets `later` or parks a ticket after expanding, when the new one reads that ticket, then it gets `low` or `open`, as S-088.2 says, and can change it like any other

### S-088.4: See it before it counts

As an app developer, I can try a conversion first, so that two million records do not teach me about the comma.

Acceptance criteria:

- Given a database, when I try the migration there, then I hear for each conversion how many records would be done, would become empty or would be left, with the reasons and IDs as above. Nothing is changed, and nobody waits
- Given a migration with conversions, when I plan, then each stands there with the fields it reads. No database is needed
- Given a role may read `notes` and not `billingNotes`, when a conversion makes `notes` from it, then the plan names the role and both fields: it will read there what it could not read before
- Given a role may read the tickets that are `open`, when `parked` becomes `open`, then the plan names the role and the field: it may see other records than before. That holds for each access rule that compares a converted field
- Given a field that is read is `personal` and the new one is not, when I finish the migration, then it fails with `migration.confirm_loss` until I say yes, as for a mark that is taken away (S-023.3)
- Given a type changes, or an option or state goes, when I finish the migration, then I say yes to it as to any other loss (S-023.3): after contracting, only the history has the old value, for as long as it is kept
- Given a type changes without a conversion, or with one direction only, when I plan, then it fails with `migration.conversion_missing`
- Given a conversion fails with a text that holds a customer's name, when I read the output, the error or a log of the run, then that text is not there

## Limits

- **What a conversion may do:** the same values always give the same result. It reaches no other record, no database, no network and no clock, and it cannot wait. It keeps nothing from one record for the next. It stays with its migration and uses nothing else of the app, so a later release does not break it. A new, empty database never runs it.
- **Which fields:** the result can be `string`, `text`, `integer`, `decimal`, `money`, `boolean`, `date`, `datetime` or `enum`. Another `precision` or `scale` counts as another type. All else is refused with `migration.unsupported_change`, and so are a `unique` field and a collection that is append-only.
- **Another text for an option** is one option that goes and one that comes, with a map between them.
- **Plugins:** a conversion for a field of a plugin is written by the app developer too, and stands in the app's migration with the plugin as the owner. That holds also for a plugin that was disabled and comes back. Without a conversion, that version of the plugin cannot be used, as today.
- **Deleted records:** what is in the trash counts as every other record. It is done too, and one that cannot be converted is named as being in the trash.
- **Order:** one conversion never sees the result of another in the same migration. A field that is removed can still be read by one.
- **A conversion that never ends:** the run can be stopped, and goes on later like one that was killed. The records that were done stay done.
- No target for the length of a run. 20 records is the number of S-027. **1 minute** is set here and not measured. It holds while at most 1,000 such records wait. With more it takes longer, and all the rest of S-088.2 holds meanwhile.
- Whoever may run a migration may do this. There is no sign-in (S-027).

## Both databases

The same records get the same values. The code runs in the framework and never in the database.

## What changes in other specs

None of this is true before it is built. Until then, S-023 and S-027 hold as they stand.

| Where                 | Today                                                           | With this                                                                  |
| --------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------- |
| S-023.1 and "Limits"  | another type, and an option or state that goes, are refused     | allowed with a conversion, for the fields above                            |
| S-023, "Limits"       | a fill value is one fixed value                                 | or it comes from a conversion                                              |
| S-023, "Not included" | a type, digits, an option, a state, upgrades with code          | only what this page does not include                                       |
| S-027.1               | a finished step never runs again                                | expanding again does what the old release changed since                    |
| S-027.1               | a migration that was edited gives `migration.changed`           | not for a conversion, as long as the migration was not expanded to its end |
| S-027.2               | an option or a state that the old release sets is read as it is | one that goes is read as what the map says                                 |
| S-027.2               | what one release changes, the other reads at once               | for a converted field, a list finds and sorts by it 1 minute later at most |
| S-027.3               | contracting fills what is still empty                           | it also works out what the old release changed                             |
| S-049.1               | filling an empty field does not count as replacing a value      | neither does a conversion                                                  |

## Not included

- A value from another record, such as a relation to a company from its name, or a sum over messages.
- One record that becomes two, two that become one, and records that move to another collection.
- One value to several, and content in parts, such as components and `json` (S-064.5 and S-070.5 say what holds there).
- Upgrades that a plugin brings along and that run by themselves (FND-14).
- Undoing a conversion after contracting. The way back is then a backup.
- Changing records at any other time than in a migration: that is an action.

## Open questions

None.
