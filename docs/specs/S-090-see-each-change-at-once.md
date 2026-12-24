# S-090: See each change at once

Status: accepted

Decisions used: OPS-01, DAT-05, DEV-01 (Agreed), DEV-03, DEV-04, DEV-05, DEV-06

## Purpose

Tom adds a field to his help desk, looks at it and changes it again, many times a day. Each time he would have to plan and finish a
migration, expand the database, and start the app anew. With one command he **develops**: the app runs and follows each file that he
saves, on a database of his own.

The example is `ticket` of RFC 1. Its **last finished migration** (S-023) knows `subject` and `resolution`. Since then Tom has added
`channel`. **The files of the app** are its configuration, its schema files, its code, and its own plugins.

## Stories

### S-090.1: Begin with one command

As an app developer, I can start everything that my app needs at once, so that I work after one step.

Acceptance criteria:

- Given a new app (S-032.5) whose packages are installed, and its database is not running, when I develop, then the database is started, has
  all tables, and the app answers. The output names its address
- Given my database from the last time is running already, when I develop, then it is used, and the records in it are as before
- Given the database can neither be reached nor started, for example without a container program, when I develop, then it ends with
  `database.unavailable`, which says what is missing and how to name a database that runs elsewhere
- Given I stop it, when it has ended, then the app has stopped as in S-014.4, and so has a database that it had started. The next time, all
  records are there. The same holds after it was killed
- Given it runs for this app, when I start it again, then the second one ends with `cli.busy`, and the first goes on

### S-090.2: Save, and see it

As an app developer, I see what I saved without another step, so that I never search for a mistake that was a forgotten step.

Acceptance criteria:

- Given the app runs, when I save any file of the app without a mistake in it, then the app answers with the new state, the types for my
  editor (DEV-05) have it too, and the output says so
- Given I save ten files at once, or again while the app is starting, when it is done, then it has the last state of all files
- Given I save a file with a mistake that a check finds (S-032.1), when I ask the app, then it answers as before, and the output names file,
  mistake and repair. The correction needs no other command, also if the mistake was there from the beginning
- Given a mistake that shows only while the app starts, when I ask the app, then nobody answers, the output has the report of S-014.2, and
  the next save tries again
- Given I am signed in, when the app has begun anew, then I still am
- Given I add a plugin to the configuration, take one away or make another choice there, when I save, then the app is locked anew (S-013) and runs
  with it. The output names the plugin and each right that it asks for
- Given an installed plugin differs from the lock file, such as after an update of the packages, when the app would begin anew, then its code
  does not run, the lock file stays, and the output has `app.lock_mismatch` with each difference, until I lock the app myself. That holds
  too if I changed the configuration at the same time

### S-090.3: Leave one change for my colleague

As an app developer, I can try a field ten times, so that my colleague reviews one change and not ten.

Acceptance criteria:

- Given I changed `channel` ten times, when I look at the migrations, then there is one unfinished one, with the difference to the last
  finished one (S-023.2)
- Given I finish it while I develop, when I save the next change, then a new unfinished one begins
- Given the same, when my colleague expands an empty database with the finished migrations, then it has the same collections, fields and
  rules as mine
- Given I got finished migrations and files from my colleague, when I develop, then my database follows, also if
  mine went another way before
- Given I develop, when any file changes, then no migration is finished by that. Only I do that, with a yes for each loss (S-023.3)

### S-090.4: Keep the records that I typed in

As an app developer, I am asked before a change loses records or values, so that I do not type them in again.

Acceptance criteria:

- Given three tickets have a `channel`, when I remove this field, then I am asked, with the name of the field and the number 3. Until I say
  yes, the app answers as before, and all values are there. The same holds for a removed collection, and for values that do not fit another
  type or a removed option
- Given the same, when I put the field back in place of an answer, then the question is gone, and nothing was lost
- Given nobody is at the terminal, when such a change is saved, then nothing is asked, the output has `migration.confirm_loss`, and the app
  answers as before
- Given I said yes to one loss, when a later change loses something else, then I am asked again. My yes holds for this database alone:
  finishing the migration asks for its own
- Given I am asked about a loss, when I read the question, then it names the database and its server too. For my own database (S-090.5), yes is
  enough. For any other, I type the name of the target each time, as S-032.4 says
- Given I renamed `channel` and kept its ID, or no record has a value in what I removed, when I save, then nothing is asked
- Given three tickets without a `channel`, when I make it required, then the app runs with the new rule, the tickets stay, and the output
  says that 3 have no value. For any stricter rule it is the same, as between expanding and contracting (S-027.2)

### S-090.5: Never touch a real app

As an operator, I know that nobody develops on the database of a real app, so that a wrong window costs nothing.

Acceptance criteria:

- Given a target that is not marked as development, or does not say what it is, when somebody develops, then it ends with
  `cli.production_target`, whatever the options. Nothing was started or changed, and the database was not asked
- Given it runs, and the settings then name such a target, when the app would begin anew, then it ends in the same way
- Given a target that is marked as development, and a database that is not empty and that developing this app did not make, when somebody develops,
  then they read which database on which server it is, and have to type the name of the target, before anything in it changes. "Yes" is not
  enough. Without a terminal, an option has to hold the name, as in S-032.4. The same holds each time that they develop on it,
  and if the settings name it while developing runs
- Given a database that developing this app made, and on which an app has run in production since, when somebody develops, then it counts as one
  that developing did not make
- Given the database has tables that no migration of this app and no developing of this app made, when somebody develops, then it ends with
  `migration.unknown_table`, names them, and they are as before. No name that is typed changes that
- Given it runs, when another computer asks for the app or for a database that it started, then nobody answers
- Given a password in the settings, or a line break in the name of a field, when anything is written to the output, then the password is not
  in it, and the text is shown as S-020 says

## Limits

- **What can change:** what the last finished migration does not know, such as `channel`, can change in every way, also its type. For what
  it knows, S-023 holds: another type for `subject` fails with `migration.unsupported_change`, and the app answers as before.
- **A ticket in a state that I remove** gets the first state, after the question of S-090.4.
- **My own database** is one that developing this app made from an empty one, and in which no app has run in production.
- **A mistake comes before a question:** as long as a file has one, nothing is asked, and the database stays as it is.
- **Killed while it changed the database,** it brings the database to the files of the moment when it is started again.
- **A request that is being answered** when the app begins anew is finished or broken off, as at every stop (S-014.4).
- **One person, one database.** Somebody else who works on the same one is not noticed.
- **Speed:** no number yet. It is measured with a small and a large app on both databases, and then stands here. The output says how long each
  new beginning took.
- It runs the code of the app and its plugins. Do not develop the app of a stranger on a computer that matters, and stop
  developing before you take over somebody's branch only to read it: it would run at once.

## Both databases

The same. One runs at a time, the one that the app names, in the lowest version that is supported (DEV-04).

## Not included

- Changing tables at a start in production: OPS-01 keeps that a step of its own.
- Changing the page in the browser without loading it again.
- Records to begin with, and the rights of the first person.
- A database for each branch of the code. After a change of branch, the questions of S-090.4 come as for any other change.

## Open questions

None.
