# S-086: Try something with real data

Status: accepted

Decisions used: TEN-02, TEN-03, OPS-02 (Agreed); FND-07, OPS-08, TRU-03 (Recommended)

## Purpose

Before a new release, Mara, the **operator**, brings the production database to a second server and tries it there. If that server believes that it is the real app, customers get their reminders twice, and a program of another company books an order twice.

A **copy** is a database that came from one in production and is not the one with which people work. The **real app** is the one with which they do.

A copy and a real app that has moved look the same from inside. So the app does not guess: it asks once. Until somebody answers, people can go on with their work, and nothing leaves it.

## Stories

### S-086.1: Notice it before anything goes out

As an operator, I am asked when a database turns up in a new place, so that a step that I forgot harms nobody.

Acceptance criteria:

- Given a database at an address that belongs to production, and the notes that the app keeps outside it (S-074.4) are where the settings say, when another database server answers at that address, such as after a failure at three in the morning, then the app goes on, and nobody is asked. An address belongs to production if the real app works there, or if its settings named it beside that one before the failure
- Given a database that was in production, when a server that runs in production finds it at any other address, or does not find those notes, such as on a second server with `localhost` in its settings too, then it starts and serves people, and the question is **open**: nothing goes out. Mails, jobs, schedules and calls that can wait do so, and a call that cannot wait fails with `app.moved_or_copied`. If only the notes could not be reached, the question ends by itself when they are found
- Given the question is open, when I ask for the state or my tools read the numbers (S-057), then they name it, since when, the last known address, the new one, and the two commands to go on: "this is a copy" (S-086.2) and "this is the real app" (S-086.3). A rule that comes with the framework reports it within 5 minutes
- Given the question is open, when something would be removed from the storage of files, or a note of S-074.4 written, then that waits too
- Given the question is open, and a workspace has a database of its own that belongs to the real app, when any server of the real app is running, also if nobody has used that workspace for hours, then the workspace answers `workspace.unavailable`. If none is running, it is served. No command changes that database before the answer: it fails with `app.real_database`
- Given the same database, when a server in development or `test` (S-057) finds it at an address that does not belong to production, then it is a copy from then on, without a question
- Given a server in development or `test`, or a command that changes a database there, such as to migrate or to reset it, when it finds a database that is not marked as a copy at an address that belongs to production, then it ends with `app.real_database`, and has changed nothing
- Given servers of the real app work with the database at this moment, when another one reaches it at a second address, then it is no copy, and that address belongs to production too. Only a server that answers now, in this database, counts. What it left there before the copy was made does not, nor what still arrives from the real database
- Given a database is a copy, when a server in development or `test` starts with it, then it stays one, and so does every copy of it. Only the command of S-086.3 ends it
- Given a database is a copy, when a server in production starts with it, then it runs as a copy at an address for which somebody said so. Elsewhere it does not start, with `app.moved_or_copied`. If no person said it, but a server found it by itself, then the question is open again instead, so that a test server cannot lock out the real app
- Given servers of the real app work with a database, when I say "this is a copy" of it, then it fails with `app.real_database`. Given none does, but its address belongs to production, then the command says so, says when one last did, and asks for my yes
- Given nobody is at the terminal, when one of the two commands is used, then S-032.2 holds

### S-086.2: Try it, and nobody outside hears of it

As an operator, I can use a copy like the app, so that I see how a release behaves with real data.

Acceptance criteria:

- Given a copy, when anything in it sends a mail or calls another program through the framework, then that does not go out, also not later, and I see how many of each kind did not. This holds for the app, plugins and the framework
- Given I name a mail address, or the address of a program, with a command, when something goes there, then it goes out. A name for "all" fails with `input.invalid`
- Given jobs that waited when the copy was made, and schedules (S-084), when their time comes, then they rest until I let them run, by kind. That includes removing what has reached its end. What rests raises no alarm. A job that comes from something done in the copy runs
- Given a value that was locked in the real app (S-078), when anything in the copy needs it, then it fails with `settings.not_set_up`, also if the server has the right key. A value that is typed in anew works
- Given a password, a sign-in, a token, a link or any other way in from the real app, when somebody uses it on the copy, then it fails as one that never existed. That includes what was made there while the question was open
- Given I name an address and a workspace with a command on the server, when it ends, then I get a link, shown once, with which that person is an owner of that workspace in the copy. No mail is sent
- Given a workspace whose own database belongs to the real app, when a copy finds its address, then neither a server nor a command reads or changes that database, and the workspace answers `workspace.unavailable`
- Given the files of the real app, when the copy is set up with the same storage, then it can read them, and never adds, changes or removes one there: saving a file fails with `files.not_ours`. The same holds for the notes of S-074.4: it writes none there
- Given I ask for the state, or sign in to the copy, when I look, then it says that this is a copy, since when, and the state says what rests

### S-086.3: Move the real app

As an operator, I can bring the app to a new server, so that people go on with it there.

Acceptance criteria:

- Given the question is open, when I say "this is the real app", then the command shows both addresses, how many mails, jobs and calls wait, and that every server at the old address has to be stopped. It asks for my yes. Before that, nothing has changed
- Given I said yes, when a server starts, then the new address belongs to production, sign-ins and tokens work, and what waited runs. No other server and no later start asks again. The old address does not belong to it any more, so a copy that is tried there later is noticed
- Given a copy was marked by mistake, or shall become the real app, when I say so, then the same holds, but what waited is decided as in S-074.2, because it may have been done already. What was typed in or let in on the copy stays, and the command names it
- Given the database also came from a backup, when both apply, then nobody is served, as S-074.2 says, and this question comes first. For the real app, S-074 follows. For a copy, it does not
- Given anybody asks for one of these commands over the network, whatever their rights, then there is none

## Limits

- **An address** is what stands in the operator's settings for the database, with its name, and not the number behind it, which may change at any time.
- **While the question is open,** people of the real app can sign in to a copy, also somebody whose rights were taken away after it was made. If the whole real app is stopped at that moment, they can change a workspace that has a database of its own. That is the price for an app that goes on at night. A host that writes a new address into the settings by itself can also give the answer with the command (S-032.2).
- **What the app cannot notice:** a second server on which the settings are the same, the address too, and the notes are found, because they were copied or both use one place, as long as no note is newer than the copy (S-074.2). Nothing is different then. The guide begins with this: set `test` before the first start, and give the copy a place of its own for notes and files. At the same address, such as `localhost`, that word gives `app.real_database`, and the command "this is a copy" goes on from there.
- **Code that goes around the framework** and calls another program by itself is not stopped. Such code can ask whether it runs in a copy, and hears "not known" while the question is open. The guide says to give a copy no secrets of the real app.
- **A workspace with a database of its own** is asked about by itself when only that database is in a new place, and each of the two commands can name such databases, so that a copy of one can be tried too. Until the answer, nothing goes out for this workspace alone.
- **The app cannot see** whether the old server is really stopped.
- **Commands to migrate** work on a copy, and before the question is answered: they send nothing out. Databases of the real app are left alone, as above.
- **A copy holds real data of people.** It has to be guarded like the real app, and removed after use.
- **Who may do this:** whoever has the settings and secrets of the app on its server, as in S-072. The history says what was answered, when, and "command line". An address in an error or the state has no name of an account and no password.
- **If several errors apply:** `security.unsafe_start`, then `app.real_database`, `app.moved_or_copied`, `backup.brought_back`, `security.wrong_key`.

## Both databases

The results are the same.

## Not included

- Making the copy. The tools of the database do that.
- Making names and addresses in a copy unreadable.
- A copy of one workspace within the app (S-060).
- Proving that a backup is good (S-074.1). That starts no server.

## Open questions

None.
