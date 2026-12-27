# S-076: A new version of the framework

Status: accepted

Decisions used: OPS-01, CON-16, EVO-13 (Agreed); EVO-03, EVO-04, EVO-09, EVO-12, OPS-13 (Recommended)

## Purpose

An app runs on the first release of the framework and is full of data. A new version closes a hole through which strangers get in. Its developer has to dare to take it, and Mara, the **operator**, has to bring it to the servers while people work.

The framework keeps data of its own beside that of the app: the history, events, jobs, sign-ins, rights, and the record of migrations. A new version may keep it in another form. S-023 and S-027 say how the app's own changes are planned and run. This spec says the same for those of the framework.

A **repair version** changes only the last part of the number, such as 0.2.3 to 0.2.4. Every other new version is a **larger** one. Below, **older** and **newer** mean the form in which data is kept, and not the number: two versions that differ only by repairs are the same one.

## Stories

### S-076.1: Know before what it will do

As an app developer, I can see what a new version changes, so that I dare to take it.

Acceptance criteria:

- Given a repair version, when I take it, then it changes nothing about how data is kept: nothing has to be expanded, and I can go back at any time
- Given a larger version is installed, when I plan, then I see each change to the framework's own data beside those of my app, with the owner `core` and the cost that S-023.1 names. I see also from when on there is no way back. With a target (S-032), I see only what is still missing there. Without one, the changes stand under the version that brought them, because nobody can know then which I have behind me
- Given my app itself did not change, when I plan or check, then there is no migration for me to write, finish or review: the framework brings its own with it
- Given a larger version that no longer keeps something of my app or its people, when I expand, then nothing is lost. When I contract, then the command names each such loss and asks for my yes there, because I have no file that could hold it. Nobody at the terminal: S-032.2
- Given an enabled plugin is not made for the new version, when I check, plan or expand with it, then it fails with
  `plugin.wrong_framework`, which names every such plugin (S-011.2). Nothing in the database has changed, so I can take the version before again
- Given a database server that is too old for the new version, when I expand, then it fails with `database.unsupported_server`, and nothing has changed
- Given schema files and finished migrations in the form of any version with the same first number, when I use them, then they are read as they are. So no version between has to be installed because of them. A lock file that is too old gives `app.lock_invalid`, and I lock the app again with the new version (S-013)

### S-076.2: Bring all data along while people work

As an operator, I can expand for a new version during the day, so that a hole is closed on the day on which I hear of it.

Acceptance criteria:

- Given any version that was ever released, and any later one with the same first number, when I expand, then it goes there in one run, and no version between them has to be installed. From another first number it starts only from the last version before the change (EVO-04). Otherwise it fails with `migration.version_skipped`, changes nothing, and names the version to install first
- Given changes of the framework and of the app, when I expand, then one run does both, those of the framework first. All that S-027.1 promises holds for both: nobody's request fails, a killed run goes on, and two runs never work at once
- Given a run was killed after the framework's part and before that of the app, when the old release goes on, then it works as before
- Given a database that an earlier version filled, when the new one reads it, then each record, its history, events, files, settings, secrets and rights are the same as before. This is tested with a stored database of each released version, on both databases
- Given a person is signed in, a token is in use, a job waits, or a request is repeated with its key, when servers change to the new version, then the sign-in and the token still count, the job is done, and the repeat gets its first answer
- Given isolated workspaces, when one of their databases was not expanded, then only that workspace is not served (S-027.2). If it is the database that lists all workspaces, the new release serves nobody and waits

### S-076.3: Stop before it does harm

As an operator, I can rely on a version to refuse data that it does not understand, so that a mistake costs minutes and no data.

Acceptance criteria:

- Given a database that was not expanded for the new version, when a server of it starts, then it answers no request, reports `migration.not_applied`, and waits
- Given a database that was contracted for a newer version, when a server of an older one starts, then it reports `migration.release_too_old`, ends, and has written nothing. The first released version can do this too, although it knows nothing of later ones
- Given an older version, when I use it to expand or contract a database that a newer one has expanded, then it fails with `migration.release_too_old`, and nothing has changed
- Given a database holds tables of the framework, and it cannot be found out for which version, such as after half a restore, when anything starts or runs there, then it fails with `migration.unknown_version`, and changes nothing. It is never taken for an empty one. A first run that was killed is not unknown: it goes on when it is started again (S-027.1)
- Given parts of the framework with different versions are installed together, when the app is checked or started, then it fails with `app.mixed_versions`, which names each part and its version, before any code of a plugin runs

### S-076.4: Go back until I decide otherwise

As an operator, I can start the version before again, so that a bad surprise is over in minutes.

Acceptance criteria:

- Given a database was expanded, when the old and the new version run side by side, or the old one runs alone again, then each reads what the other wrote. What the old one does not know stays as it is, and it leaves a job that it does not know (S-055.3)
- Given a role, a restriction or a token has something in it that the old version does not know, when it decides by it, then it refuses. It never passes over that part, because it could be what protects a record
- Given no process of the old version runs and 24 hours have passed, when I contract, then the framework's part goes with it, under the conditions of S-027.3. Without that call, nothing is ever contracted
- Given it was contracted, when I look at the record of migrations, then it names both versions, what was removed and when. From then on, only a backup leads back

## Limits

- **What a version below 1.0 promises:** data always comes along. Code and configuration may have to change, and the notes of the version say where.
- **A hole that can be closed only by keeping data in another form** needs a larger version. Its notes say so first. Whoever goes back opens the hole again, and the notes say that too.
- **The framework's data carries the number of its form** from the first released version on (EVO-12). That is what S-076.3 rests on, and it cannot be added later.
- **A plugin that is made for one exact version** does not fit a repair version either, and holds up the whole app. Only its author can change that.
- **If several errors apply,** they come in this order: `app.mixed_versions`, `plugin.wrong_framework`, `database.unsupported_server`, `migration.unknown_version`, `migration.release_too_old`, `migration.version_skipped`, then those of S-027.
- **Who may do this:** as in S-027, whoever holds an account that may change tables. No sign-in, and nothing over the network.
- **Errors** name versions and parts, never content of records.

## Both databases

The results are the same. What S-027 says about a Galera cluster holds here too: a change of the framework that needs a new index on a table with records waits for the same test (OPS-11). Until then, no version may need one there.

## Not included

- New versions of plugins, and data that they change with code (FND-14). Asking before a version is installed which plugins fit it.
- Changing the code of the app for a new version, and tools for that (EVO-06).
- Hundreds of databases, one after the other (OPS-10).
- Telling anybody that a new version exists, and how long an old one gets repairs.
- Backup and restore.

## Open questions

None.
